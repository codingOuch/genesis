import {
  Comfy,
  h3Graph,
  type H3Mode,
  type RenderSpec,
  type Graph,
  type JobResult,
  type Task,
  frameCount,
} from "./comfy";
export type Asset = "first" | "last" | "video";
export type VideoSettings = {
  kind: "local" | "workflow" | "minimax" | "wan";
  mode: H3Mode;
  model: string;
  key: string;
  url: string;
  template?: Graph;
  rawGraph?: Graph;
  workflowFile?: string;
  bindings?: Record<number, string>;
};
export const defaults: VideoSettings = {
  kind: "local",
  mode: "pair",
  model: "MiniMax-H3",
  key: "",
  url: "https://api.minimax.io",
};
export const isCloud = (kind: VideoSettings["kind"]) =>
  kind === "minimax" || kind === "wan";
export function selectProvider(
  kind: VideoSettings["kind"],
  previous: VideoSettings,
): VideoSettings {
  if (isCloud(kind))
    return kind === "wan"
      ? {
          ...defaults,
          kind,
          model: "wan2.7-i2v",
          url: "https://dashscope.aliyuncs.com",
        }
      : { ...defaults, kind };
  return {
    ...defaults,
    kind,
    mode: previous.mode,
    template: previous.template,
    rawGraph: previous.rawGraph,
    workflowFile: previous.workflowFile,
    bindings: previous.bindings,
  };
}
export const modes: Record<H3Mode, string> = {
  pair: "首尾帧",
  frame: "首帧",
  motion: "运镜视频",
  reference: "参考图",
};
export interface VideoProvider {
  title: string;
  assets: Asset[];
  test(): Promise<string>;
  submit(
    spec: RenderSpec,
    media: Partial<Record<Asset, Blob>>,
    signal: AbortSignal,
    report: (s: string) => void,
  ): Promise<string | Task>;
  result(id: string, signal: AbortSignal): Promise<JobResult | null>;
  status?(id: string): Promise<string>;
  cancel?(id: string): Promise<void>;
  watch?(
    id: string,
    client: string,
    report: (message: string) => void,
  ): () => void;
}
const fields = [
  "prompt",
  "seed",
  "width",
  "height",
  "seconds",
  "frames",
  "h3frames",
  "first",
  "last",
  "video",
];
export function hasPrompt(graph: Graph) {
  return Object.values(graph).some((node) =>
    JSON.stringify(node.inputs).includes("{{prompt}}"),
  );
}
export function readTemplate(text: string, allowUnbound = false): Graph {
  if (text.length > 3000000) throw Error("工作流文件超过 3 MB");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Error("文件必须是有效的 JSON");
  }
  const g = parsed?.prompt ?? parsed;
  if (
    !g ||
    Array.isArray(g) ||
    typeof g !== "object" ||
    Object.keys(g).length === 0 ||
    Object.values<any>(g).some(
      (v) =>
        !v?.class_type ||
        typeof v.class_type !== "string" ||
        !v.inputs ||
        Array.isArray(v.inputs) ||
        typeof v.inputs !== "object",
    )
  )
    throw Error("需要 ComfyUI 的 API 格式工作流，请使用 Export (API)");
  if (!allowUnbound && !hasPrompt(g))
    throw Error("请在正向提示词字段填入 {{prompt}} 占位符");
  for (const m of text.matchAll(/{{(\w+)}}/g))
    if (!fields.includes(m[1])) throw Error("未知占位符 " + m[1]);
  return g;
}
export function fillGraph(
  template: Graph,
  values: Record<string, unknown>,
): Graph {
  function replace(v: any): any {
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, n]) => [k, replace(n)]),
      );
    if (typeof v !== "string") return v;
    const exact = v.match(/^{{(\w+)}}$/);
    if (exact && Object.hasOwn(values, exact[1])) return values[exact[1]];
    return v.replace(/{{(\w+)}}/g, (_, k) => String(values[k] ?? ""));
  }
  return Object.fromEntries(
    Object.entries(template).map(([k, node]) => [
      k,
      { class_type: node.class_type, inputs: replace(node.inputs) },
    ]),
  );
}
function sourceNames(mode: H3Mode): Asset[] {
  if (mode === "motion") return ["video"];
  if (mode === "frame") return ["first"];
  return ["first", "last"];
}
function templateAssets(graph?: Graph) {
  const text = JSON.stringify(graph ?? {});
  return (["first", "last", "video"] as const).filter((k) =>
    text.includes("{{" + k + "}}"),
  );
}
function localProvider(settings: VideoSettings): VideoProvider {
  const api = new Comfy(),
    workflow = settings.kind === "workflow",
    mode = settings.mode;
  const assets = workflow
    ? templateAssets(settings.template)
    : sourceNames(mode);
  return {
    title: workflow ? "ComfyUI 工作流" : "MiniMax H3 · 本地",
    assets,
    async test() {
      if (workflow) {
        if (!settings.template) throw Error("请先导入工作流并绑定正向提示词");
        const types = [
          ...new Set(Object.values(settings.template).map((n) => n.class_type)),
        ];
        if (types.length > 100) throw Error("工作流节点种类超过 100");
        for (const name of types) await api.node(name);
        return "已连接 · " + types.length + " 种节点可用";
      }
      const data = await api.discover(mode);
      return (
        "已连接 · H3 " +
        (["motion", "reference"].includes(mode) ? "Ref2VA" : "FL2VA") +
        (data.turbo ? " · Turbo" : "")
      );
    },
    async submit(spec, media, signal, report) {
      if (workflow && !settings.template) throw Error("请先选择工作流");
      const files = workflow ? null : await api.discover(mode);
      const names: Partial<Record<Asset, string>> = {};
      for (const key of assets) {
        report(key === "video" ? "正在导入预演视频…" : "正在导入取景画面…");
        names[key] = await api.upload(media[key]!, signal);
      }
      const graph = workflow
        ? fillGraph(settings.template!, {
            ...spec,
            ...names,
            frames: Math.round(spec.seconds * 24),
            h3frames: frameCount(spec.seconds),
          })
        : h3Graph(spec, files!, mode, names.video ?? names.first!, names.last);
      report("提交本地渲染任务…");
      return api.submit(graph, signal);
    },
    result: (id, signal) => api.result(id, signal),
    status: (id) => api.jobStatus(id),
    cancel: (id) => api.cancel(id),
    watch: (id, client, report) => api.watch(id, client, workflow, report),
  };
}
function dataUri(blob: Blob) {
  return new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result));
    reader.onerror = () => fail(Error("参考素材读取失败"));
    reader.readAsDataURL(blob);
  });
}
function cloudClient({ url, key, model }: VideoSettings, version: string) {
  function endpoint() {
    let root;
    try {
      root = new URL(url.trim());
    } catch {
      throw Error("请检查视频 API 地址");
    }
    if (
      root.protocol !== "https:" ||
      root.username ||
      root.password ||
      root.search ||
      root.hash
    )
      throw Error("云端视频 API 需要 HTTPS 地址，不要在 URL 中放入密钥");
    if (!key.trim() || !model.trim())
      throw Error("请填写视频模型和专用 API Key");
    const base = root.href.replace(/\/+$/, "");
    return base.endsWith(version) ? base : base + version;
  }
  return async function send(
    path: string,
    signal: AbortSignal,
    payload?: unknown,
    extra: Record<string, string> = {},
  ) {
    const result = await fetch(endpoint() + path, {
      method: payload ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + key.trim(),
        ...(payload ? { "Content-Type": "application/json" } : {}),
        ...extra,
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }).catch((e) => {
      if (signal.aborted) throw e;
      throw Error("连接视频服务失败，请检查网络、地址和跨域设置");
    });
    if (!result.ok)
      throw Error(
        "视频服务返回 HTTP " + result.status + "，请检查额度、参数和权限",
      );
    const data = await result.json().catch(() => {
      throw Error("请检查视频接口地址，响应不是 JSON");
    });
    if (!data || data.error || data.success === false)
      throw Error("视频服务拒绝了请求");
    return data;
  };
}
function cloudVideo(value: unknown, id: string) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw Error("云端未返回有效视频地址");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("云端返回的视频地址无效");
  return { url: url.href, filename: "Genesis-" + id + ".mp4" };
}
function miniMaxProvider(settings: VideoSettings): VideoProvider {
  const { model, mode } = settings;
  const send = cloudClient(settings, "/v2");
  const assets = sourceNames(mode);
  return {
    title: "MiniMax V2 · " + model,
    assets,
    async test() {
      const response = await send(
        "/query/video_generation?page_num=1&page_size=1",
        new AbortController().signal,
      );
      if (!Array.isArray(response.items)) throw Error("未识别任务列表响应");
      return "已连接 · 已验证视频任务列表访问权限";
    },
    async submit(spec, media, signal, report) {
      if (spec.seconds < 4 || spec.seconds > 15)
        throw Error("云端 H3 需要 4 至 15 秒的镜头");
      const content: unknown[] = [{ type: "text", text: spec.prompt }];
      for (const name of assets) {
        const url = await dataUri(media[name]!);
        if (name === "video")
          content.push({
            type: "video_url",
            role: "reference_video",
            video_url: { url },
          });
        else
          content.push({
            type: "image_url",
            role: mode === "reference" ? "reference_image" : name + "_frame",
            image_url: { url },
          });
      }
      report("提交至所选云端服务…");
      const { task_id } = await send("/video_generation", signal, {
        model,
        content,
        duration: spec.seconds,
        resolution: "768P",
        ratio:
          spec.width === spec.height
            ? "1:1"
            : spec.width > spec.height
              ? "16:9"
              : "9:16",
      });
      if (!task_id) throw Error("云端未返回任务编号");
      return String(task_id);
    },
    async result(id, signal) {
      const data = await send(
        "/query/video_generation/" + encodeURIComponent(id),
        signal,
      );
      const task = data.task ?? data;
      if (["failed", "expired", "canceled", "cancelled"].includes(task.status))
        throw Error("云端视频任务失败或已失效");
      if (!task.status) throw Error("未识别云端任务状态");
      if (task.status !== "succeeded") return null;
      return cloudVideo(task.content?.url, id);
    },
  };
}
function wanProvider(settings: VideoSettings): VideoProvider {
  const { model, mode } = settings;
  const send = cloudClient(settings, "/api/v1");
  const assets = sourceNames(mode);
  return {
    title: "百炼 · " + model,
    assets,
    async test() {
      const response = await send(
        "/models?page_size=1",
        new AbortController().signal,
      );
      if (!Array.isArray(response.output?.models))
        throw Error("未识别百炼模型列表");
      return "已连接 · 已验证百炼模型列表访问权限";
    },
    async submit(spec, media, signal, report) {
      if (!["frame", "pair"].includes(mode))
        throw Error("万相图生视频仅配置了首帧及首尾帧模式");
      if (spec.seconds < 2 || spec.seconds > 15)
        throw Error("万相 2.7 需要 2 至 15 秒的镜头");
      const references = await Promise.all(
        assets.map(async (asset) => ({
          type: asset + "_frame",
          url: await dataUri(media[asset]!),
        })),
      );
      report("正在提交万相视频任务…");
      const data = await send(
        "/services/aigc/video-generation/video-synthesis",
        signal,
        {
          model: model.trim(),
          input: { prompt: spec.prompt, media: references },
          parameters: {
            duration: spec.seconds,
            resolution: "720P",
            prompt_extend: false,
          },
        },
        { "X-DashScope-Async": "enable" },
      );
      if (!data.output?.task_id) throw Error("百炼未返回任务编号");
      return String(data.output.task_id);
    },
    async result(id, signal) {
      const { output } = await send("/tasks/" + encodeURIComponent(id), signal);
      if (["PENDING", "RUNNING"].includes(output?.task_status)) return null;
      if (output?.task_status !== "SUCCEEDED")
        throw Error("万相视频任务失败、已取消或已过期");
      return cloudVideo(output.video_url, id);
    },
  };
}
export function provider(settings: VideoSettings) {
  switch (settings.kind) {
    case "minimax":
      return miniMaxProvider(settings);
    case "wan":
      return wanProvider(settings);
    default:
      return localProvider(settings);
  }
}
