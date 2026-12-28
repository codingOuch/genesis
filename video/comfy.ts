// API-format graphs only. No local paths or workflow-specific node IDs are required.
export type Graph = Record<
  string,
  {
    class_type: string;
    inputs: Record<string, unknown>;
    _meta?: { title?: string };
  }
>;
export type H3Files = {
  model: string;
  encoder: string;
  vae: string;
  turbo?: string;
  dynamicFormat: boolean;
};
export type H3Mode = "frame" | "pair" | "reference" | "motion";
export type RenderSpec = {
  prompt: string;
  width: number;
  height: number;
  seconds: number;
  seed: number;
};
export type JobResult = { url: string; filename: string };
export type Task = { id: string; client: string };
export const defaultRoot = "/genesis-comfy";
export const frameCount = (seconds: number) =>
  Math.max(5, Math.round((seconds * 24 - 5) / 17) * 17 + 5);

export class Comfy {
  root: string;
  constructor(root = defaultRoot) {
    this.root = root.replace(/\/+$/, "");
  }
  private async json(
    route: string,
    options: RequestInit = {},
    timeout = 18000,
  ) {
    try {
      const response = await fetch(this.root + route, {
        ...options,
        credentials: "omit",
        redirect: "error",
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(timeout)])
          : AbortSignal.timeout(timeout),
      });
      if (response.status === 502 || response.status === 503)
        throw Error("无法连接本机 ComfyUI，请先启动服务并检查端口");
      const data = await response.json();
      if (
        route.startsWith("/api/jobs/") &&
        response.status === 404 &&
        data?.error === "Job not found" &&
        !options.method
      )
        return { status: "missing" };
      if (!response.ok || data.error) {
        const details = Object.entries<any>(data.node_errors ?? {})
          .map(
            ([id, item]) =>
              (item.class_type ?? id) +
              " · " +
              item.errors?.map((e: any) => e.message).join(" "),
          )
          .join("，");
        throw Error(
          (
            details ||
            data.error?.message ||
            "ComfyUI HTTP " + response.status
          ).slice(0, 220),
        );
      }
      return data;
    } catch (e) {
      if (e instanceof TypeError || e instanceof SyntaxError)
        throw Error("无法连接 ComfyUI，请检查端口和本机转发设置");
      if ((e as Error).name === "TimeoutError") throw Error("ComfyUI 响应超时");
      throw e;
    }
  }
  async node(name: string) {
    const node = (await this.json("/object_info/" + encodeURIComponent(name)))[
      name
    ];
    if (!node) throw Error("当前 ComfyUI 缺少节点 " + name);
    return node;
  }
  async discover(mode: H3Mode): Promise<H3Files> {
    const ref = mode === "reference" || mode === "motion";
    if (mode === "motion")
      await Promise.all([
        this.node("LoadVideo"),
        this.node("GetVideoComponents"),
      ]);
    const [unet, clip, vae, lora, save] = await Promise.all(
      [
        "UNETLoader",
        "CLIPLoader",
        "VAELoader",
        "LoraLoaderModelOnly",
        "SaveVideo",
        ref ? "MiniMaxH3ReferenceToVideo" : "MiniMaxH3ImageToVideo",
        "CreateVideo",
        "VAEDecode",
        "LoadImage",
        "SamplerCustomAdvanced",
      ].map((name) => this.node(name)),
    );
    const choices = (node: any, name: string): string[] => {
      const v = node.input.required[name];
      return Array.isArray(v?.[0]) ? v[0] : (v?.[1]?.options ?? []);
    };
    const pick = (list: string[], preferred: RegExp[], what: string) => {
      for (const pat of preferred) {
        const path = list.find((s) => pat.test(s));
        if (path) return path;
      }
      throw Error("找不到 H3 " + what + "，请检查 ComfyUI 模型目录");
    };
    const model = pick(
      choices(unet, "unet_name"),
      [ref ? /minimax[-_]h3.*ref2v/i : /minimax[-_]h3.*fl2v/i],
      "扩散模型",
    );
    const encoder = pick(
      choices(clip, "clip_name"),
      [/qwen3vl_32b_minimax_h3_nvfp4_awq/i, /minimax[-_]h3/i],
      "文本编码器",
    );
    const videoVae = pick(
      choices(vae, "vae_name"),
      [/minimax[-_]h3.*video.*vae.*int8/i, /minimax[-_]h3.*video.*vae/i],
      "视频 VAE",
    );
    const turbo = choices(lora, "lora_name").find((s) =>
      (ref
        ? /minimax[-_]h3.*ref2v.*turbo/i
        : /minimax[-_]h3.*fl2v.*turbo/i
      ).test(s),
    );
    return {
      model,
      encoder,
      vae: videoVae,
      turbo,
      dynamicFormat:
        save.input.required.format?.[0] === "COMFY_DYNAMICCOMBO_V3",
    };
  }
  async upload(blob: Blob, signal?: AbortSignal) {
    const body = new FormData();
    const ext =
      blob.type === "video/webm"
        ? "webm"
        : blob.type === "video/mp4"
          ? "mp4"
          : "png";
    body.append("image", blob, "genesis-" + crypto.randomUUID() + "." + ext);
    body.append("subfolder", "Genesis");
    body.append("type", "input");
    const info = await this.json(
      "/upload/image",
      { method: "POST", body, signal },
      90000,
    );
    if (!info?.name) throw Error("ComfyUI 未返回素材文件名");
    return [info.subfolder, info.name].filter(Boolean).join("/");
  }
  async submit(graph: Graph, signal?: AbortSignal): Promise<Task> {
    const client = "genesis-" + crypto.randomUUID();
    const data = await this.json(
      "/prompt",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: client, prompt: graph }),
        signal,
      },
      60000,
    );
    if (!data?.prompt_id) throw Error("没有收到视频任务编号");
    return { id: data.prompt_id, client };
  }
  async jobStatus(id: string) {
    const data = await this.json("/api/jobs/" + encodeURIComponent(id));
    return data.status as string;
  }
  async cancel(id: string) {
    const result = await this.json(
      "/api/jobs/" + encodeURIComponent(id) + "/cancel",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    if (result.cancelled !== true) throw Error("服务没有确认取消此任务");
  }
  watch(
    id: string,
    client: string,
    workflow: boolean,
    report: (message: string) => void,
  ) {
    const events = new EventSource(
      this.root +
        "/progress/" +
        encodeURIComponent(id) +
        "?client=" +
        encodeURIComponent(client),
    );
    const stages: Record<string, string> = {
      "1": "加载 H3 扩散模型",
      "2": "加载文本编码器",
      "3": "载入视频 VAE",
      "4": "加载加速权重",
      "5": "读取参考素材",
      "6": "读取尾帧",
      "7": "编码提示词和参考素材",
      "8": "初始化噪声",
      "9": "配置提示词引导",
      "10": "准备采样器",
      "11": "计算采样计划",
      "12": "H3 正在采样",
      "13": "解码视频画面",
      "14": "合成视频",
      "15": "保存 MP4",
      "16": "提取参考视频帧",
    };
    events.onmessage = (e) => {
      const { node, value, max } = JSON.parse(e.data);
      const label = (!workflow && stages[node]) || "执行工作流节点 " + node;
      report(label + (max ? " · " + value + " / " + max : ""));
    };
    // Older ComfyUI versions can still use the independent history poll.
    events.onerror = () => events.close();
    return () => events.close();
  }
  async result(id: string, signal?: AbortSignal): Promise<JobResult | null> {
    const row = (
      await this.json("/history/" + encodeURIComponent(id), { signal })
    )[id];
    if (!row) return null;
    const error = row.status?.messages?.find(
      (v: any) =>
        v[0] === "execution_error" || v[0] === "execution_interrupted",
    );
    if (error || row.status?.status_str === "error") {
      const detail = error?.[1];
      throw Error(
        (detail?.node_type ?? "ComfyUI") +
          " · " +
          String(detail?.exception_message ?? "生成中断").slice(0, 160),
      );
    }
    // LoadVideo also publishes the uploaded MP4 as a UI preview. Always choose a
    // saved output ahead of a temporary preview and never return an input.
    for (const type of ["output", "temp"])
      for (const item of Object.values<any>(row.outputs ?? {})) {
        for (const list of [item.images, item.videos, item.gifs]) {
          if (!Array.isArray(list)) continue;
          const file = list.find(
            (a) =>
              a &&
              (a.type ?? "output") === type &&
              /\.(mp4|webm|mkv|mov)$/i.test(a.filename),
          );
          if (file) {
            const query = new URLSearchParams({
              filename: file.filename,
              subfolder: file.subfolder ?? "",
              type: file.type || "output",
            });
            return {
              url: this.root + "/view?" + query.toString(),
              filename: file.filename,
            };
          }
        }
      }
    if (row.status?.completed)
      throw Error("工作流已结束，但没有保存视频，请检查 SaveVideo 节点");
    return null;
  }
}

export function h3Graph(
  spec: RenderSpec,
  files: H3Files,
  mode: H3Mode,
  first: string,
  last?: string,
): Graph {
  const graph: Graph = {};
  const node = (
    id: string,
    class_type: string,
    inputs: Record<string, unknown>,
  ) => {
    graph[id] = { class_type, inputs };
    return [id, 0] as const;
  };
  let model = node("1", "UNETLoader", {
    unet_name: files.model,
    weight_dtype: "default",
  });
  const clip = node("2", "CLIPLoader", {
    clip_name: files.encoder,
    type: "minimax",
    device: "default",
  });
  const vae = node("3", "VAELoader", { vae_name: files.vae });
  if (files.turbo)
    model = node("4", "LoraLoaderModelOnly", {
      model,
      lora_name: files.turbo,
      strength_model: 1,
    });
  const ref = mode === "reference" || mode === "motion";
  const input =
    mode === "motion"
      ? node("16", "GetVideoComponents", {
          video: node("5", "LoadVideo", { file: first }),
        })
      : node("5", "LoadImage", { image: first });
  const end = last ? node("6", "LoadImage", { image: last }) : undefined;
  const source =
    mode === "motion"
      ? { ref_image_size: "match", "ref_videos.ref_video_1": input }
      : ref
        ? {
            ref_image_size: "match",
            "ref_images.ref_image_1": input,
            ...(end ? { "ref_images.ref_image_2": end } : {}),
          }
        : { first_frame: input, ...(end ? { last_frame: end } : {}) };
  const prompt =
    mode === "motion"
      ? "<Video 1> " + spec.prompt
      : ref
        ? "<Picture 1>" + (end ? " <Picture 2>" : "") + " " + spec.prompt
        : spec.prompt;
  const conditioning = node(
    "7",
    ref ? "MiniMaxH3ReferenceToVideo" : "MiniMaxH3ImageToVideo",
    {
      clip,
      vae,
      prompt,
      width: spec.width,
      height: spec.height,
      length: frameCount(spec.seconds),
      ...source,
    },
  );
  const noise = node("8", "RandomNoise", { noise_seed: spec.seed });
  const guider = node("9", "BasicGuider", { model, conditioning });
  const sampler = node("10", "KSamplerSelect", {
    sampler_name: "res_multistep",
  });
  const sigmas = node("11", "BasicScheduler", {
    model,
    scheduler: "simple",
    steps: files.turbo ? (ref ? 4 : 8) : 20,
    denoise: 1,
  });
  const samples = node("12", "SamplerCustomAdvanced", {
    noise,
    guider,
    sampler,
    sigmas,
    latent_image: ["7", 1],
  });
  const images = node("13", "VAEDecode", { samples, vae });
  const video = node("14", "CreateVideo", { images, fps: 24 });
  node("15", "SaveVideo", {
    video,
    filename_prefix: "Genesis/shot",
    format: "mp4",
    ...(files.dynamicFormat ? { "format.codec": "auto" } : { codec: "auto" }),
  });
  return graph;
}
