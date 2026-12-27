import { useState, useRef, useEffect } from "react";
import { Cable, CheckCircle2, LoaderCircle, AlertCircle } from "lucide-react";
import {
  applySettings,
  config,
  probeConnection,
  type Settings,
} from "./connection";
import { patch, say } from "./world";
type Status = { kind: "pending" | "ok" | "error"; text: string };
export function ModelSettings() {
  const [draft, edit] = useState<Settings>({ ...config });
  const [status, report] = useState<Status | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const change = (key: keyof Settings, value: string) => {
    pending.current?.abort();
    pending.current = null;
    report(null);
    edit({ ...draft, [key]: value });
  };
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
      <h3>模型连接</h3>
      {(["url", "model", "key"] as const).map((k, i) => (
        <label key={k}>
          {["Base URL", "Model", "API Key"][i]}
          {i === 2 && <span>仅当前页面有效</span>}
          <input
            type={i === 2 ? "password" : "text"}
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
      <p>
        测试仅验证只读工具调用，可能消耗少量额度。创世时，指令和世界状态会发送至所填服务。
      </p>
      {status && (
        <div role="status" className={"probe " + status.kind}>
          {status.kind === "ok" ? (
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
