import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Clapperboard,
  Sun,
  CloudSnow,
  CloudRain,
  Moon,
  CloudFog,
  Settings2,
  Save,
  ScanEye,
  ArrowUp,
  Sparkles,
  X,
  MapPin,
  Footprints,
  Feather,
  Undo2,
  Redo2,
  FolderOpen,
  RotateCcw,
  LoaderCircle,
  Eye,
} from "lucide-react";
import { ui, patch, say, undo, save, restore, reset, run } from "./world";
import { start, view, keys } from "./game";
import { create, cancel } from "./ai";
import { config } from "./connection";
import { ModelSettings } from "./ModelSettings";
import { SaveSlots, WorldRules, weatherName } from "./WorldStatus";
import { film, showDirector } from "./director";
import { jobs } from "./video/render";
import "./style.css";
const Director = lazy(async () => ({
  default: (await import("./FilmPanel")).Director,
}));
function App() {
  const filming = film((s) => s.open);
  const job = jobs((s) => s.stage);
  const { world: w, msg, busy, ready, god, config: open, saveSlot } = ui();
  const [line, write] = useState("");
  useEffect(() => {
    const openSettings = () => {
      if (location.hash === "#settings") {
        patch({ config: true });
        history.replaceState(
          null,
          "",
          location.origin + location.pathname + location.search,
        );
      }
    };
    openSettings();
    window.addEventListener("hashchange", openSettings);
    start(document.querySelector("canvas")!).catch((e) => {
      console.error(e);
      patch({ msg: e.message });
    });
    return () => window.removeEventListener("hashchange", openSettings);
  }, []);
  const Icon =
    w.weather === "snow"
      ? CloudSnow
      : w.weather === "rain"
        ? CloudRain
        : w.weather === "fog"
          ? CloudFog
          : w.time < 6 || w.time >= 18
            ? Moon
            : Sun;
  const send = () => {
    if (busy) return cancel();
    if (!line.trim()) return;
    if (!config.key && config.url.includes("api.openai.com")) {
      patch({ config: true });
      return;
    }
    document.querySelector("input")?.blur();
    create(line.trim()).then((success) => {
      if (!success) write((current) => current || line);
    });
    write("");
  };
  return (
    <div
      className={(w.blank ? "studio" : "valley") + (filming ? " filming" : "")}
      onClick={(e) => {
        if (e.target instanceof Element) e.target.closest("button")?.blur();
      }}
    >
      <canvas />
      <div className="shade" />
      <header>
        <svg
          width="38"
          height="44"
          viewBox="0 0 40 46"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M20 2 38 31 20 43 2 31Z M2 31 20 17 38 31 M20 2V17L13 32 20 43 27 32 20 17 M13 32H27" />
          <path fill="currentColor" d="M20 25 23 30 20 35 17 30Z" />
        </svg>
        GENESIS
        <i />
        <span>
          <Icon size={19} />
          <span aria-label="当前天气">{weatherName(w.weather)}</span>
          {[Math.floor(w.time) % 24, Math.floor(w.time * 60) % 60]
            .map((n) => String(n).padStart(2, "0"))
            .join(":")}
        </span>
      </header>
      <nav>
        <button
          title="导演模式"
          aria-label="导演模式"
          onClick={() => showDirector()}
        >
          {job === "rendering" || job === "preparing" ? (
            <LoaderCircle className="spin" />
          ) : (
            <Clapperboard />
          )}
        </button>
        {[
          [god ? "第一人称 V" : "上帝视角 V", god ? Eye : ScanEye, view],
          ["保存世界", Save, () => save()],
          ["世界设置", Settings2, () => patch({ config: true })],
        ].map(([title, I, click]: any) => (
          <button key={title} title={title} aria-label={title} onClick={click}>
            <I />
            {title === "保存世界" && (
              <span className="slot-number" aria-hidden="true">
                {saveSlot}
              </span>
            )}
          </button>
        ))}
      </nav>
      <div className="aim" />
      <aside>
        <div>
          {w.fly || god ? <Feather /> : <Footprints />}
          {god ? "上帝视角" : w.fly ? "飞行中" : "探索中"}
        </div>
        <div>
          <MapPin />
          <span id="coords">X 0 Y 2 Z 24</span>
        </div>
        {w.rules.length > 0 && (
          <div className="rule-badge">
            {w.rules.length} 条世界法则 ·{" "}
            {w.dayLength ? "持续演化" : "昼夜暂停"}
          </div>
        )}
      </aside>
      <footer>
        {(msg || !ready) && (
          <output>
            {busy && <LoaderCircle className="spin" />}
            {msg || "正在构建世界…"}
          </output>
        )}
        <form
          className="bar"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Sparkles size={25} />
          <input
            aria-label="创世指令"
            maxLength={1500}
            onFocus={() => keys.clear()}
            placeholder="描述你想创造的世界…"
            value={line}
            onChange={(e) => write(e.target.value)}
          />
          <button title={busy ? "取消" : "创造"}>
            {busy ? <X /> : <ArrowUp />}
          </button>
        </form>
        <small>
          <kbd>WASD</kbd> 移动 <kbd>Space</kbd> 跳跃 <kbd>F</kbd> 飞行{" "}
          <kbd>Enter</kbd> 输入
        </small>
      </footer>
      {filming && (
        <Suspense fallback={<output>正在打开导演模式…</output>}>
          <Director />
        </Suspense>
      )}
      {open && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) patch({ config: false });
          }}
        >
          <section>
            <h2>
              世界设置
              <button title="关闭" onClick={() => patch({ config: false })}>
                <X />
              </button>
            </h2>
            <div className="row">
              {[
                [Undo2, "撤销", () => undo()],
                [Redo2, "重做", () => undo(true)],
                [FolderOpen, "读档", restore],
                [RotateCcw, "重置", reset],
              ].map(([I, label, f]: any) => (
                <button
                  key={label}
                  onClick={() => {
                    f();
                    patch({ config: false });
                  }}
                >
                  <I />
                  {label}
                </button>
              ))}
            </div>
            <SaveSlots />
            <WorldRules />
            <label>
              世界时间 · {Math.floor(w.time)} 时
              <input
                type="range"
                min="0"
                max="23.99"
                step=".1"
                value={w.time}
                onChange={(e) =>
                  run([{ name: "setTime", args: { hour: +e.target.value } }])
                }
              />
            </label>
            <ModelSettings />
            {w.entities.length > 0 && (
              <details className="objects">
                <summary>当前世界 · {w.entities.length} 个对象</summary>
                <div>
                  {w.entities
                    .slice()
                    .reverse()
                    .map((entity) => {
                      const river = w.edits.find(
                        (edit) => edit.anchor === entity.id,
                      );
                      return (
                        <p key={entity.id}>
                          <b>{entity.id}</b>　{+entity.scale.toFixed(2)}×　X{" "}
                          {+entity.x.toFixed(1)}　Z {+entity.z.toFixed(1)}
                          {river && (
                            <span>环河半径 {+river.r.toFixed(2)} m</span>
                          )}
                        </p>
                      );
                    })}
                </div>
              </details>
            )}
            <p>
              点击画面锁定鼠标，Esc 释放 · Shift 加速 · E 互动 · V 切换视角 ·
              飞行时 Space 上升，Q 下降
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
