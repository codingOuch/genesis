import { useState, useRef, useEffect } from "react";
import { Cable, CheckCircle2, LoaderCircle, AlertCircle } from "lucide-react";
import {
  applySettings,
  config,
  probeConnection,
  type Settings,
} from "./connection";
import { patch, say } from "./world";
type Status = { kind: "pending" | "ok" | "found" | "error"; text: string };
export function ModelSettings() {
  const [draft, edit] = useState<Settings>({ ...config });
  const [status, report] = useState<Status | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const change = (key: keyof Settings, value: string) => {
    pending.current?.abort();
    pending.current = null;
    report(null);
    if (key === "url") setModels([]);
    edit({ ...draft, [key]: value, ...(key === "url" ? { key: "" } : {}) });
  };
  async function useLocal() {
    pending.current?.abort();
    const ctrl = new AbortController();
    pending.current = ctrl;
    const url = "http://127.0.0.1:11434/v1";
    edit({ url, key: "", model: "" });
    setModels([]);
    report({ kind: "pending", text: "正在读取本机模型列表…" });
    try {
      const r = await fetch(url + "/models", {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(6500)]),
      });
      if (!r.ok) throw Error();
      const list: string[] = (await r.json()).data
        .map((m: { id: string }) => m.id)
        .filter((s: unknown) => typeof s === "string" && s.length > 0);
      if (ctrl.signal.aborted) return;
      setModels(list);
      if (!list.length) {
        report({ kind: "error", text: "本机服务尚未安装模型" });
        return;
      }
      edit({
        url,
        key: "",
        model: list.includes(draft.model) ? draft.model : list[0],
      });
      report({
        kind: "found",
        text:
          "已发现 " + list.length + " 个本机模型，点击测试连接验证工具调用。",
      });
    } catch {
      if (!ctrl.signal.aborted)
        report({
          kind: "error",
          text: "未连接到本机 Ollama，请启动服务或调整端口",
        });
    } finally {
      if (pending.current === ctrl) pending.current = null;
    }
  }
  const test = async () => {
    if (pending.current) {
      pending.current.abort();
      pending.current = null;
      report(null);
      return;
    }
    const ctrl = new AbortController();
    pending.current = ctrl;
    report({ kind: "pending", text: "正在验证模型的工具调用…" });
    try {
      const text = await probeConnection(draft, ctrl.signal);
      if (!ctrl.signal.aborted) report({ kind: "ok", text });
    } catch (e) {
      if (!ctrl.signal.aborted)
        report({ kind: "error", text: (e as Error).message });
    } finally {
      if (pending.current === ctrl) pending.current = null;
    }
  };
  function apply() {
    try {
      applySettings(draft);
      patch({ config: false });
      say(
        status?.kind === "ok" ? "模型已连接 · " + config.model : "配置已应用",
      );
    } catch (e) {
      report({ kind: "error", text: (e as Error).message });
    }
  }
  return (
    <div className="model">
      <h3>
        模型连接
        <button
          className="useLocal"
          onClick={useLocal}
          disabled={!!pending.current}
        >
          本机 Ollama
        </button>
      </h3>
      {(["url", "model", "key"] as const).map((k, i) => (
        <label key={k}>
          {["Base URL", "Model", "API Key"][i]}
          {i === 2 && <span>仅当前页面有效</span>}
          <input
            type={i === 2 ? "password" : "text"}
            list={k === "model" && models.length ? "localModels" : undefined}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={
              [
                "https://api.openai.com/v1",
                "模型名称",
                "无需密钥的本机服务可留空",
              ][i]
            }
            value={draft[k]}
            onChange={(e) => change(k, e.target.value)}
          />
        </label>
      ))}
      <datalist id="localModels">
        {models.map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      <p>
        测试仅验证只读工具调用，可能消耗少量额度。创世时，指令和世界状态会发送至所填服务。
      </p>
      {status && (
        <div role="status" className={"probe " + status.kind}>
          {status.kind === "ok" || status.kind === "found" ? (
            <CheckCircle2 />
          ) : status.kind === "pending" ? (
            <LoaderCircle className="spin" />
          ) : (
            <AlertCircle />
          )}
          {status.text}
        </div>
      )}
      <div className="actions">
        <button onClick={test} className="probeButton">
          <Cable />
          {status?.kind === "pending" ? "取消测试" : "测试连接"}
        </button>
        <button
          className="apply"
          disabled={status?.kind === "pending"}
          onClick={apply}
        >
          应用设置
        </button>
      </div>
    </div>
  );
}
