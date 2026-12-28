import { create } from "zustand";
import { frameCount, type JobResult } from "./comfy";
import {
  defaults,
  isCloud,
  provider,
  type Asset,
  type VideoProvider,
  type VideoSettings,
} from "./providers";
import { downloadFile, picture, previsualize, resolution } from "../director";
import type { Shot } from "../cinema";
import { state } from "../world";
type Stage = "idle" | "preparing" | "rendering" | "done" | "error" | "paused";
type Recent = JobResult & { id: string; title: string };
type RenderState = {
  stage: Stage;
  message: string;
  local: boolean;
  started: number;
  id: string;
  recent: Recent[];
  settings: VideoSettings;
  shortEdge: number;
};
const storage = "genesis-video-jobs";
const pending = "genesis-video-pending";
const meta = "genesis-video-meta";
let client = "";
function clearPending() {
  if (localStorage.getItem(pending) === jobs.getState().id) {
    localStorage.removeItem(pending);
    localStorage.removeItem(meta);
  }
}
function stored(): Recent[] {
  try {
    return JSON.parse(localStorage.getItem(storage) ?? "[]")
      .filter((r: Recent) => r.url.startsWith("/genesis-comfy/view?"))
      .slice(0, 6);
  } catch {
    return [];
  }
}
const prior = localStorage.getItem(pending) ?? "";
let previousSettings = defaults,
  previousStart = 0;
if (prior)
  try {
    const saved = JSON.parse(localStorage.getItem(meta) ?? "null");
    if (saved?.id === prior && /^genesis-[a-f0-9-]{36}$/.test(saved.client)) {
      client = saved.client;
      if (saved.kind === "workflow")
        previousSettings = { ...defaults, kind: "workflow" };
      if (Number.isFinite(saved.started)) previousStart = saved.started;
    }
  } catch {
    /* Backward compatible with older task IDs. */
  }
export const jobs = create<RenderState>(() => ({
  stage: prior ? "paused" : "idle",
  message: prior ? "上次的本地任务可继续查询" : "",
  started: previousStart,
  id: prior,
  recent: stored(),
  local: true,
  settings: defaults,
  shortEdge: 320,
}));
export const updateJob = jobs.setState;
let controller: AbortController | undefined;
let selectedProvider: VideoProvider | undefined = prior
  ? provider(previousSettings)
  : undefined;
const report = (message: string) => updateJob({ message });
async function monitor(api: VideoProvider, id: string, signal: AbortSignal) {
  let stageText = "";
  const stop =
    client && api.watch
      ? api.watch(id, client, (text) => {
          if (!signal.aborted) {
            stageText = text;
            report(text);
          }
        })
      : undefined;
  try {
    await poll(api, id, signal, () => stageText);
  } finally {
    stop?.();
  }
}
async function poll(
  api: VideoProvider,
  id: string,
  signal: AbortSignal,
  detail: () => string,
) {
  let hadStatus = !!api.status;
  let failures = 0,
    missing = 0;
  while (!signal.aborted) {
    let result;
    try {
      result = await api.result(id, signal);
      failures = 0;
    } catch (e) {
      if (signal.aborted) return;
      if (!/超时|连接|network|fetch/i.test((e as Error).message)) throw e;
      if (++failures > 4) {
        updateJob({
          stage: "paused",
          message: "暂时无法获取进度，可稍后继续查询",
        });
        return;
      }
      report("正在重新连接渲染服务…");
    }
    if (signal.aborted) return;
    if (result) {
      const recent = [
        { ...result, id, title: api.title },
        ...jobs.getState().recent.filter((r) => r.id !== id),
      ].slice(0, 6);
      updateJob({ recent, stage: "done", message: "视频已完成" });
      if (jobs.getState().local) {
        localStorage.setItem(
          storage,
          JSON.stringify(
            recent.filter((r) => r.url.startsWith("/genesis-comfy/")),
          ),
        );
        clearPending();
      }
      return;
    }
    if (!failures && hadStatus) {
      try {
        const status = await api.status!(id);
        if (signal.aborted) return;
        missing = status === "missing" ? missing + 1 : 0;
        if (missing >= 2) {
          updateJob({
            stage: "paused",
            message: "找不到本机任务，可能已清除历史。请重试或选择不再跟踪。",
          });
          return;
        }
        if (status === "pending") report("已排入 ComfyUI 队列");
        else if (status === "in_progress")
          report(detail() || "本机 GPU 正在生成视频");
        else if (["cancelled", "canceled", "failed"].includes(status)) {
          throw Error("视频任务已中止");
        }
      } catch (e) {
        if ((e as Error).message === "视频任务已中止") throw e;
        hadStatus = false;
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 2200));
  }
}
function fail(e: unknown, signal: AbortSignal) {
  if (signal.aborted) return;
  updateJob({
    stage: "error",
    message: (e as Error).message?.slice(0, 200) || "视频生成失败",
  });
  if (jobs.getState().local) clearPending();
}
export async function resumeJob() {
  const { id, stage } = jobs.getState();
  if (!selectedProvider || !id || stage !== "paused") return;
  controller = new AbortController();
  const { signal } = controller;
  updateJob({
    stage: "rendering",
    message: "正在查询任务…",
    started: jobs.getState().started || Date.now(),
  });
  try {
    await monitor(selectedProvider, id, signal);
  } catch (e) {
    fail(e, signal);
  }
}
export async function stopJob() {
  const { stage, id, local } = jobs.getState();
  if (stage === "rendering" && id && selectedProvider?.cancel) {
    try {
      await selectedProvider.cancel(id);
    } catch {
      if (jobs.getState().stage === "rendering" && jobs.getState().id === id) {
        controller?.abort();
        updateJob({
          stage: "paused",
          message: "服务未确认取消，任务可能仍在运行。可继续查询。",
        });
      }
      return;
    }
    if (jobs.getState().stage === "done" || jobs.getState().id !== id) return;
    clearPending();
  }
  controller?.abort();
  if (!local && id) {
    updateJob({ stage: "paused", message: "已暂停查询，云端仍可能继续生成" });
    return;
  }
  updateJob({ stage: "idle", message: "已取消任务", id: "" });
}
export function discardTracking() {
  controller?.abort();
  clearPending();
  updateJob({ stage: "idle", id: "", message: "" });
}
export async function renderShot(shot: Shot, previewOnly = false) {
  const { settings, shortEdge, stage } = jobs.getState();
  if (["preparing", "rendering", "paused"].includes(stage)) return;
  controller = new AbortController();
  const { signal } = controller;
  const local = !isCloud(settings.kind) || previewOnly;
  const api = (selectedProvider = provider(settings));
  const version = state().version;
  updateJob({
    stage: "preparing",
    message: "准备画面…",
    started: Date.now(),
    id: "",
    local,
  });
  try {
    const { width, height } = resolution(
      shot.ratio,
      previewOnly ? 544 : local ? shortEdge : 768,
    );
    const spec = {
      width,
      height,
      seconds: shot.seconds,
      prompt: shot.prompt.trim(),
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
    };
    if (!previewOnly && !spec.prompt) throw Error("请描述想生成的画面");
    if (!previewOnly && settings.kind === "minimax" && spec.seconds < 4)
      throw Error("云端 H3 需要至少 4 秒的镜头");
    const media: Partial<Record<Asset, Blob>> = {};
    if (!previewOnly && local) {
      report("正在检查模型…");
      await api.test();
      signal.throwIfAborted();
    }
    if (previewOnly || api.assets.includes("video")) {
      const count =
        local && settings.kind === "local" && !previewOnly
          ? frameCount(shot.seconds)
          : 24 * shot.seconds;
      media.video = await previsualize(
        shot,
        count,
        width,
        height,
        (p) => report("导出 3D 预演 · " + p + "%"),
        signal,
      );
      if (previewOnly) {
        downloadFile(media.video, "Genesis-" + shot.id + ".mp4");
        updateJob({ stage: "idle", message: "已导出无界面 MP4 预演" });
        return;
      }
    }
    for (const key of ["first", "last"] as const)
      if (api.assets.includes(key)) {
        signal.throwIfAborted();
        media[key] = await picture(
          shot,
          key === "first" ? 0 : 1,
          width,
          height,
        );
      }
    if (version !== state().version) throw Error("世界已变更，请重新生成");
    signal.throwIfAborted();
    const task = await api.submit(spec, media, signal, report);
    if (signal.aborted) return;
    const id = typeof task === "string" ? task : task.id;
    client = typeof task === "string" ? "" : task.client;
    if (local) {
      localStorage.setItem(
        meta,
        JSON.stringify({
          id,
          client,
          kind: settings.kind,
          started: jobs.getState().started,
        }),
      );
      localStorage.setItem(pending, id);
    }
    updateJob({ id, stage: "rendering", message: "视频任务已提交" });
    await monitor(api, id, signal);
  } catch (e) {
    fail(e, signal);
  }
}
