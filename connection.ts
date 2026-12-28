import { tools, validateOperation, type Op } from "./world";

export interface Settings {
  url: string;
  model: string;
  key: string;
}
export const config: Settings = {
  url: localStorage.getItem("genURL") || "https://api.openai.com/v1",
  model: localStorage.getItem("genModel") || "gpt-4.1-mini",
  key: "",
};

export function normalize(settings: Settings): Settings {
  const model = settings.model.trim(),
    key = settings.key.trim();
  let url: URL;
  try {
    url = new URL(settings.url.trim());
  } catch {
    throw Error("Base URL 格式错误，请填写完整地址");
  }
  if (url.username || url.password || url.search || url.hash)
    throw Error("Base URL 中请勿包含账号、密钥或查询参数");
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw Error("远程接口需要 HTTPS，本机服务可以使用 HTTP");
  if (!model) throw Error("请填写 Model");
  if (!key && url.hostname === "api.openai.com") throw Error("请填写 API Key");
  if (/[\r\n]/.test(key)) throw Error("API Key 中存在换行符");
  const path = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/, "");
  return { url: url.origin + path, model, key };
}
export function applySettings(settings: Settings) {
  const next = normalize(settings);
  Object.assign(config, next);
  localStorage.setItem("genURL", next.url);
  localStorage.setItem("genModel", next.model);
}
export function localOllama(settings: Settings = config) {
  return (
    !settings.key &&
    /^http:\/\/(?:localhost|127\.0\.0\.1):11434\/v1$/.test(settings.url)
  );
}
// Ask the selected local service about its own capabilities. Keep the
// provider default for other models, older versions and remote endpoints.
const quickModels = new Map<string, boolean>();
async function supportsQuickCalls(s: Settings, signal: AbortSignal) {
  if (!localOllama(s)) return false;
  const name = JSON.stringify([s.url, s.model]);
  if (quickModels.has(name)) return quickModels.get(name);
  try {
    const res = await fetch(new URL("/api/show", s.url), {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: s.model }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
    const info = res.ok ? await res.json() : null;
    const quick =
      info?.thinking?.default === true &&
      Array.isArray(info.thinking.values) &&
      info.thinking.values.includes(false);
    quickModels.set(name, quick);
    return quick;
  } catch {
    return false;
  }
}
// Explicit UI action for single-GPU setups. Never send a service credential or
// ask the server to unload a model other than the one selected for this scene.
export async function releaseOllama() {
  if (!localOllama()) throw Error("请先接入本机 Ollama");
  const root = new URL(config.url).origin;
  const model = config.model;
  const request: RequestInit = {
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(20000),
  };
  const loaded = async () => {
    const r = await fetch(root + "/api/ps", request);
    if (!r.ok) throw Error();
    const { models } = await r.json();
    return models.some((m: { name: string; model: string }) =>
      [model, model + ":latest"].some(
        (name) => m.name === name || m.model === name,
      ),
    );
  };
  if (!(await loaded())) return "当前语言模型未占用显存";
  const r = await fetch(root + "/api/generate", {
    ...request,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, keep_alive: 0, stream: false }),
  });
  if (!r.ok) throw Error();
  for (let i = 0; i < 24; i++) {
    if (!(await loaded())) return "已卸载本机语言模型，下次输入时会重新加载";
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw Error("Ollama 仍在运行当前模型");
}

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type Message = {
  role: "assistant" | "tool" | "system" | "user";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
};
type Update = (status: string) => void;
type RequestOptions = {
  useDefaultReasoning?: boolean;
  messages: Message[];
  settings: Settings;
  signal: AbortSignal;
  progress?: Update;
  probe?: boolean;
};
type Answer = {
  message: Message;
  streamed: boolean;
  strict: boolean;
  quick: boolean;
};
const probeTools = tools.filter((t) => t.function.name === "queryWorld");
const profiles = new Map<string, { strict: boolean; stream: boolean }>();
function failure(status: number, info: string) {
  if (status === 401 || status === 403)
    return "身份验证失败，请检查 API Key 和模型权限";
  if (status === 404) return "找不到接口或模型，请检查 Base URL 和 Model";
  if (status === 429) return "请求过于频繁或额度不足，请稍后再试";
  if (status === 402) return "服务余额不足";
  if (status >= 500) return "模型服务暂时不可用";
  if (/context|token limit/i.test(info))
    return "模型上下文不足，请切换支持更长上下文的模型";
  if (/model/i.test(info) && !/tools?/i.test(info))
    return "模型不可用，请检查 Model";
  if (/tools?|function.call/i.test(info))
    return "模型或接口不支持当前工具调用格式";
  return "接口拒绝了请求，请核对模型名称和兼容性";
}

// Never display the raw response from an API error, since providers can echo the key.
export async function request(options: RequestOptions): Promise<Answer> {
  const { url, model, key } = normalize(options.settings);
  const { signal, messages, progress, probe } = options;
  const id = JSON.stringify([url, model]);
  let { strict, stream } = profiles.get(id) ?? { strict: true, stream: true };
  // A local service may have to load the entire model before its first token.
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(url).hostname,
  );
  const deadline = AbortSignal.timeout(local ? 240000 : probe ? 45000 : 105000);
  const combined = AbortSignal.any([signal, deadline]);
  let quick =
    !options.useDefaultReasoning &&
    (await supportsQuickCalls({ url, key, model }, combined));
  for (;;) {
    const list = probe ? probeTools : tools;
    const sentTools = strict
      ? list
      : list.map(({ type, function: { name, parameters, description } }) => ({
          type,
          function: { name, parameters, description },
        }));
    try {
      const r = await fetch(url + "/chat/completions", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: combined,
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          tools: sentTools,
          stream,
          ...(quick ? { reasoning_effort: "none", temperature: 0.12 } : {}),
        }),
      });
      if (!r.ok) {
        const info = (await r.text()).slice(0, 3000);
        if ([400, 422].includes(r.status)) {
          if (quick && /reasoning|thinking/i.test(info)) {
            quick = false;
            quickModels.set(id, false);
            continue;
          }
          if (stream && /stream/i.test(info)) {
            stream = false;
            progress?.("接口不支持流式响应，正在改用 JSON…");
            continue;
          }
          if (
            strict &&
            /strict|additionalProperties|schema|tools?\[\d+\].function/i.test(
              info,
            )
          ) {
            strict = false;
            progress?.("正在尝试兼容工具格式…");
            continue;
          }
        }
        throw Error("HTTP " + r.status + " · " + failure(r.status, info));
      }
      const answer = await readAnswer(r, progress);
      if (!answer.message.tool_calls?.length && !answer.message.content)
        throw Error("接口没有返回可用消息，请检查模型和接口协议");
      profiles.set(id, { strict, stream });
      return { ...answer, strict, quick: !!quick };
    } catch (e) {
      if (signal.aborted) throw Error("已取消");
      if (deadline.aborted) throw Error("连接超时，请检查模型响应速度或网络");
      if (e instanceof TypeError)
        throw Error("网络连接失败，请检查地址、服务状态或跨域设置（CORS）");
      if (e instanceof SyntaxError)
        throw Error("响应格式错误，需要 Chat Completions 的 JSON 或 SSE 响应");
      throw e;
    }
  }
}
const parse = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    throw new SyntaxError();
  }
};
async function readAnswer(
  r: Response,
  progress?: Update,
): Promise<Omit<Answer, "strict" | "quick">> {
  if (!r.body) throw Error("接口返回空响应");
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "",
    streamed = false,
    done = false,
    finish = "",
    content = "",
    reasoning = "";
  const calls: ToolCall[] = [];
  let count = 0;
  function append(json: any) {
    if (json?.error) throw Error("模型服务返回错误，请检查接口配置和额度");
    const choice = json?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finish = choice.finish_reason;
    const d = choice.delta ?? choice.message;
    if (!d) return;
    if (typeof d.content === "string") content += d.content;
    if (typeof d.reasoning_content === "string")
      reasoning += d.reasoning_content;
    if (Array.isArray(d.tool_calls))
      for (const [i, part] of d.tool_calls.entries()) {
        const idx = part.index ?? i;
        if (!Number.isInteger(idx) || idx < 0 || idx >= 100)
          throw Error("工具序号无效");
        const c = (calls[idx] ??= {
          id: "",
          type: "function",
          function: { name: "", arguments: "" },
        });
        if (typeof part.id === "string" && part.id) c.id = part.id;
        if (typeof part.function?.name === "string")
          c.function.name += part.function.name;
        const args = part.function?.arguments;
        if (args != null)
          c.function.arguments +=
            typeof args === "string" ? args : JSON.stringify(args);
        if (part.function?.name)
          progress?.(
            "正在规划 · " +
              calls
                .filter(Boolean)
                .map((v) => v.function.name)
                .slice(-3)
                .join(" → "),
          );
      }
    if (d.content && !calls.length) progress?.(content.slice(-90));
  }
  try {
    while (!done) {
      const chunk = await reader.read();
      count += chunk.value?.length ?? 0;
      if (count > 2000000) throw Error("模型响应超长，已停止接收");
      buf += chunk.value ?? "";
      if (!streamed && /^\s*(?:data:|event:|:|id:|retry:)/.test(buf))
        streamed = true;
      if (streamed) {
        if (chunk.done) buf += "\n";
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const line of lines) {
          const row = line.trim();
          if (!row.startsWith("data:")) continue;
          const value = row.slice(5).trim();
          if (!value) continue;
          if (value === "[DONE]") {
            done = true;
            break;
          }
          append(parse(value));
        }
      }
      if (chunk.done) break;
    }
    if (!streamed) append(parse(buf));
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (streamed && !finish && !done) throw Error("流式响应中断，未应用任何变更");
  if (finish === "length") throw Error("模型输出达到长度限制，请拆分指令");
  if (finish === "content_filter") throw Error("模型服务未完成本次请求");
  if (Array.from(calls).some((c) => !c?.function.name || !c.id))
    throw Error("模型返回的工具调用缺少名称或 ID");
  return {
    streamed,
    message: {
      role: "assistant",
      content: content || null,
      ...(reasoning ? { reasoning_content: reasoning } : {}),
      ...(calls.length ? { tool_calls: calls } : {}),
    },
  };
}

export function operation(call: ToolCall): Op {
  let args;
  try {
    args = JSON.parse(call.function.arguments || "{}");
  } catch {
    throw Error("工具参数不是有效 JSON");
  }
  const op = { name: call.function.name, args };
  validateOperation(op);
  return op;
}

export async function probeConnection(settings: Settings, signal: AbortSignal) {
  const start = performance.now();
  const { message, streamed, strict } = await request({
    settings,
    signal,
    probe: true,
    messages: [
      {
        role: "system",
        content:
          "Verify native function calling. Only issue the specified function call. Do not reply in text.",
      },
      { role: "user", content: "Call queryWorld once at x=0 and z=0." },
    ],
  });
  if (message.tool_calls?.length !== 1)
    throw Error(
      "已连通，但模型没有按要求调用工具。请选用支持 Tool Calling 的模型",
    );
  const { name, args } = operation(message.tool_calls[0]);
  if (name !== "queryWorld" || args.x !== 0 || args.z !== 0)
    throw Error("已连通，但模型返回的工具或坐标不正确");
  return (
    "连接成功 · 工具调用已验证 · " +
    (streamed ? "SSE" : "JSON") +
    (strict ? "" : " 兼容") +
    " · " +
    ((performance.now() - start) / 1000).toFixed(1) +
    " 秒"
  );
}
