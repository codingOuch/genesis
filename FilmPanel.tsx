import { useEffect, useState, type CSSProperties } from "react";
import {
  ChevronLeft,
  Camera,
  Video,
  Clapperboard,
  Plus,
  Trash2,
  Play,
  Pause,
  SkipBack,
  Save,
  LoaderCircle,
  Download,
  Focus,
  X,
  Film,
  RefreshCw,
  Image as Photo,
  Square,
  MousePointer2,
} from "lucide-react";
import { ui, editShots, poses, say, state, save } from "./world";
import {
  movements,
  ratios,
  insertFrame,
  planShot,
  reframe,
  type Ratio,
  type Shot,
  type Motion,
} from "./cinema";
import {
  activeShot,
  film,
  updateFilm,
  closeDirector,
  currentFrame,
  showDirector,
  scrub,
  picture,
  resolution,
  downloadFile,
} from "./director";
import {
  jobs,
  updateJob,
  renderShot,
  resumeJob,
  stopJob,
  discardTracking,
} from "./video/render";
import {
  provider,
  modes,
  readTemplate,
  selectProvider,
  isCloud,
  type VideoSettings,
} from "./video/providers";
import { frameCount } from "./video/comfy";
import { localOllama, releaseOllama } from "./connection";
import "./director.css";

const fmt = (s: number) => s.toFixed(1) + "s";
const nameOf = (s: Shot) =>
  s.motion === "custom" ? "手动机位" : movements[s.motion];
function changeShot(id: string, changes: Partial<Shot>) {
  editShots(
    (state().world.shots ?? []).map((s) =>
      s.id === id ? { ...s, ...changes } : s,
    ),
  );
}
function addShot(shot: Omit<Shot, "id">) {
  const next = { ...shot, id: "cam-" + crypto.randomUUID().slice(0, 8) };
  editShots([...(state().world.shots ?? []), next]);
  showDirector(next);
}
function JobStatus() {
  const { stage, message, started, id, local } = jobs();
  const running = stage === "preparing" || stage === "rendering";
  const [now, update] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    update(Date.now());
    const timer = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, started]);
  if (!message) return null;
  return (
    <div className={"job " + stage} role="status">
      {running && <LoaderCircle className="spin" />}
      <div>
        {message}
        {running && (
          <b> · {Math.max(0, Math.floor((now - started) / 1000))}s</b>
        )}
        {id && <small title={id}>任务 {id.slice(0, 12)}</small>}
      </div>
      {running && (
        <button title={local ? "取消任务" : "停止查询"} onClick={stopJob}>
          <Square />
        </button>
      )}
      {stage === "paused" && (
        <>
          <button title="继续查询" onClick={resumeJob}>
            <RefreshCw />
          </button>
          <button title="不再跟踪" onClick={discardTracking}>
            <X />
          </button>
        </>
      )}
    </div>
  );
}
function ShotPrompt({ shot }: { shot: Shot }) {
  const [draft, set] = useState(shot.prompt);
  useEffect(() => set(shot.prompt), [shot.prompt]);
  return (
    <textarea
      value={draft}
      aria-label="视频提示词"
      maxLength={1500}
      rows={4}
      onChange={(e) => set(e.target.value)}
      onBlur={() => {
        if (shot.prompt !== draft) changeShot(shot.id, { prompt: draft });
      }}
      placeholder="描述画面、材质、光线和运动…"
    />
  );
}
function RenderPanel({ shot }: { shot?: Shot }) {
  const { settings, stage, recent, shortEdge } = jobs();
  const { kind, mode } = settings;
  const cloud = isCloud(kind);
  const [probe, setProbe] = useState(""),
    [checking, check] = useState(false);
  const [releasing, release] = useState(false),
    [memory, setMemory] = useState("");
  const languageBusy = ui((s) => s.busy);
  const [confirmCloud, confirm] = useState(false);
  const busy =
    ["preparing", "rendering", "paused"].includes(stage) || releasing;
  function change(partial: Partial<VideoSettings>) {
    updateJob({ settings: { ...settings, ...partial } });
    setProbe("");
    confirm(false);
  }
  async function test() {
    check(true);
    setProbe("正在检查服务…");
    try {
      setProbe(await provider(settings).test());
    } catch (e) {
      setProbe((e as Error).message);
    } finally {
      check(false);
    }
  }
  const ratio = shot?.ratio ?? "16:9";
  const size = resolution(ratio, shortEdge);
  return (
    <div className="filmControls">
      <h4>视频模型</h4>
      <select
        aria-label="视频模型"
        value={kind}
        disabled={busy || checking}
        onChange={(e) =>
          change(
            selectProvider(e.target.value as VideoSettings["kind"], settings),
          )
        }
      >
        <option value="local">MiniMax H3 · 本机 ComfyUI</option>
        <option value="workflow">自定义 ComfyUI 工作流</option>
        <option value="minimax">MiniMax V2 · 云端</option>
        <option value="wan">万相 2.7 · 阿里云百炼</option>
      </select>
      {cloud && (
        <>
          <input
            disabled={busy || checking}
            value={settings.url}
            aria-label="视频 API 地址"
            onChange={(e) => change({ url: e.target.value, key: "" })}
          />
          <input
            disabled={busy || checking}
            value={settings.model}
            aria-label="视频模型名称"
            onChange={(e) => change({ model: e.target.value })}
          />
          <input
            disabled={busy || checking}
            type="password"
            autoComplete="off"
            value={settings.key}
            placeholder="独立视频 API Key"
            onChange={(e) => change({ key: e.target.value })}
          />
          <p>
            将取景素材和提示词发往所填服务，按服务商定价计费。密钥仅保留在当前页面。
          </p>
        </>
      )}
      {kind === "workflow" ? (
        <>
          <input
            type="file"
            accept=".json"
            aria-label="导入 API 工作流"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                change({ template: readTemplate(await file.text()) });
                setProbe("已导入 " + file.name);
              } catch (err) {
                change({ template: undefined });
                setProbe((err as Error).message);
              }
            }}
          />
          <p>
            仅导入可信的 API JSON。用 {"{{prompt}}"} 指定正向提示词，可绑定{" "}
            {"{{first}}"}、{"{{last}}"} 或 {"{{video}}"}。
          </p>
        </>
      ) : (
        <label>
          参考方式
          <select
            aria-label="参考方式"
            value={mode}
            disabled={busy || checking}
            onChange={(e) =>
              change({ mode: e.target.value as VideoSettings["mode"] })
            }
          >
            {Object.entries(modes)
              .filter(([k]) => kind !== "wan" || ["frame", "pair"].includes(k))
              .map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
          </select>
        </label>
      )}
      <button className="wide" onClick={test} disabled={checking || busy}>
        <RefreshCw className={checking ? "spin" : ""} />
        检测视频模型
      </button>
      {probe && (
        <div className="filmNote" role="status">
          {probe}
        </div>
      )}
      {!cloud && localOllama() && (
        <>
          <button
            className="wide"
            disabled={busy || checking || languageBusy}
            onClick={async () => {
              release(true);
              setMemory("正在检查本机显存…");
              try {
                setMemory(await releaseOllama());
              } catch {
                setMemory("未能释放显存，请检查本机 Ollama 或等待模型空闲");
              } finally {
                release(false);
              }
            }}
          >
            为视频释放 Ollama 显存
          </button>
          {memory && (
            <div className="filmNote" role="status">
              {memory}
            </div>
          )}
        </>
      )}
      {shot ? (
        <>
          <h4>视频提示词</h4>
          <ShotPrompt key={shot.id} shot={shot} />
          {!cloud && (
            <label>
              输入尺寸
              <select
                aria-label="输入尺寸"
                value={shortEdge}
                disabled={busy}
                onChange={(e) =>
                  updateJob({ shortEdge: Number(e.target.value) })
                }
              >
                {[320, 480, 640, 768].map((n) => {
                  const s = resolution(ratio, n);
                  return (
                    <option key={n} value={n}>
                      {s.width} × {s.height}
                      {n === 320 ? " · 快速测试" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          {kind === "local" && (
            <p>
              {size.width} × {size.height} · {frameCount(shot.seconds)} 帧 · 24
              fps
              <br />
              本机 GPU 渲染。首次加载大模型可能需要几分钟。
            </p>
          )}
          {cloud && (
            <p>
              {kind === "minimax"
                ? "云端 H3 · 768P · 4 至 15 秒"
                : "万相图生视频 · 720P · 2 至 15 秒"}
              <br />
              成片链接有时限，请及时下载。
            </p>
          )}
          <button
            className="wide primary"
            disabled={busy || checking}
            onClick={() => {
              if (cloud && !confirmCloud) {
                confirm(true);
                return;
              }
              confirm(false);
              const fresh = activeShot();
              if (fresh) void renderShot(fresh);
            }}
          >
            <Video />
            {cloud
              ? confirmCloud
                ? "确认提交计费任务"
                : "使用云端生成"
              : "生成视频"}
          </button>
        </>
      ) : (
        <p>先在「镜头」里添加一个机位或规划运镜。</p>
      )}
      <JobStatus />
      {recent.length > 0 && (
        <>
          <h4>最近成片</h4>
          {recent.map((r, i) => (
            <div className="clip" key={r.id}>
              <video
                controls
                playsInline
                preload={i ? "none" : "metadata"}
                src={r.url}
              />
              <a
                href={r.url}
                download={r.filename}
                target="_blank"
                rel="noreferrer"
              >
                <Download />
                {r.title} · {r.filename}
              </a>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
export function Director() {
  const w = ui((s) => s.world),
    { msg } = ui(),
    f = film();
  const shots = w.shots ?? [],
    shot = activeShot(),
    index = shot ? shots.indexOf(shot) : -1;
  const [panel, panelTo] = useState<"shot" | "render">("shot");
  const [target, choose] = useState(
    shot?.target ?? w.focus ?? w.entities[0]?.id ?? "",
  );
  const [motion, move] = useState<Motion>(
    shot && shot.motion !== "custom" ? shot.motion : "orbit",
  );
  const ratio = shot?.ratio ?? f.ratio,
    seconds = shot?.seconds ?? 5;
  const subject = w.entities.find((e) => e.id === target);
  const stage = jobs((s) => s.stage),
    busy = ["preparing", "rendering", "paused"].includes(stage);
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      say((e as Error).message);
    }
  };
  const smart = (replace = false) =>
    guard(() => {
      if (!subject) return;
      const planned = planShot(
        w,
        { ...subject, ...poses.get(subject.id) },
        motion,
        seconds,
        ratio,
        (replace && shot?.prompt) ||
          "保持场景主体、材质和空间布局一致，" +
            movements[motion] +
            "镜头，光影自然，画面连贯平稳。",
      );
      if (replace && shot) {
        changeShot(shot.id, planned);
        scrub(0);
      } else addShot(planned);
    });
  const record = (append = false) =>
    guard(() => {
      if (!shot || append)
        addShot({
          ratio,
          seconds,
          motion: "custom",
          frames: [currentFrame(0)],
          prompt: "保持构图与主体一致，自然光照，画面平稳。",
        });
      else {
        changeShot(shot.id, insertFrame(shot, currentFrame(f.cursor)));
        scrub(f.cursor);
      }
    });
  const snap = async () => {
    try {
      const size = resolution(ratio, 768);
      const blob = await picture(
        f.viewing ? shot : undefined,
        f.cursor,
        size.width,
        size.height,
      );
      downloadFile(blob, "Genesis-frame.png");
      say("已导出 PNG");
    } catch (e) {
      say((e as Error).message);
    }
  };
  const go = (s: Shot) => {
    showDirector(s);
    if (s.target) choose(s.target);
    if (s.motion !== "custom") move(s.motion);
  };
  return (
    <div
      className="director"
      style={{ "--ratio": ratios[ratio] } as CSSProperties}
    >
      <div className="filmTop">
        <button onClick={closeDirector} title="返回世界">
          <ChevronLeft />
          返回世界
        </button>
        <strong>
          <Clapperboard /> 导演模式
        </strong>
        <div className="filmActions">
          <button onClick={save} title="保存世界和镜头">
            <Save />
            保存
          </button>
          <button onClick={snap} title="导出当前画面">
            <Photo />
            取景
          </button>
          <button
            disabled={!shot || busy}
            onClick={() => shot && renderShot(shot, true)}
          >
            <Download />
            导出预演
          </button>
        </div>
      </div>
      <div className="filmStage">
        <div id="finder">
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className="filmBar">
        <div className="filmActions">
          <button
            className={!f.viewing ? "selected" : ""}
            onClick={() => updateFilm({ viewing: !f.viewing, playing: false })}
            disabled={!shot}
          >
            <MousePointer2 />
            {f.viewing ? "自由取景" : "回到预演"}
          </button>
          <button disabled={!shot} onClick={() => scrub(0)} title="回到开头">
            <SkipBack />
          </button>
          <button
            disabled={!shot}
            className="primary"
            title={f.playing ? "暂停" : "播放运镜"}
            onClick={() =>
              updateFilm({
                playing: !f.playing,
                cursor: f.cursor >= 1 ? 0 : f.cursor,
                viewing: true,
              })
            }
          >
            {f.playing ? <Pause /> : <Play />}
          </button>
          <span>
            {fmt(f.cursor * seconds)} / {fmt(seconds)}
          </span>
          <button className="pin" onClick={() => record()} title="记录当前机位">
            <Camera />
            记录机位
          </button>
        </div>
        <div className="transport">
          <input
            aria-label="运镜时间轴"
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={f.cursor}
            disabled={!shot}
            onChange={(e) => scrub(+e.target.value)}
          />
          {shot?.frames.map((frame, i) => (
            <button
              key={frame.time}
              style={{ left: frame.time * 100 + "%" }}
              title={"机位 " + (i + 1)}
              onClick={() => scrub(frame.time)}
            />
          ))}
        </div>
        {msg ? (
          <div className="directorTip">{msg}</div>
        ) : (
          panel === "shot" && <JobStatus />
        )}
      </div>
      <div className="filmSide">
        <div className="filmTabs">
          <button
            className={panel === "shot" ? "selected" : ""}
            onClick={() => panelTo("shot")}
          >
            <Focus />
            镜头
          </button>
          <button
            className={panel === "render" ? "selected" : ""}
            onClick={() => panelTo("render")}
          >
            <Film />
            视频生成{busy && <LoaderCircle className="spin" />}
          </button>
        </div>
        {panel === "render" ? (
          <RenderPanel shot={shot} />
        ) : (
          <div className="filmControls">
            <h4>
              分镜列表{" "}
              <button title="新建当前取景" onClick={() => record(true)}>
                <Plus />
              </button>
            </h4>
            {shots.length ? (
              <div className="shotList">
                {shots.map((s, i) => (
                  <button
                    key={s.id}
                    className={i === index ? "selected" : ""}
                    onClick={() => go(s)}
                  >
                    <b>{String(i + 1).padStart(2, "0")}</b>
                    {nameOf(s)} · {s.target ?? "自由"} <span>{s.seconds}s</span>
                  </button>
                ))}
              </div>
            ) : (
              <p>记录当前机位，或选中一个主体来规划运镜。</p>
            )}
            <div className="pair">
              <label>
                画幅
                <select
                  aria-label="画幅"
                  value={ratio}
                  onChange={(e) => {
                    const value = e.target.value as Ratio;
                    updateFilm({ ratio: value });
                    if (shot) changeShot(shot.id, reframe(w, shot, value));
                  }}
                >
                  {Object.keys(ratios).map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                镜头时长
                <select
                  aria-label="镜头时长"
                  disabled={!shot}
                  value={seconds}
                  onChange={(e) =>
                    shot && changeShot(shot.id, { seconds: +e.target.value })
                  }
                >
                  {Array.from({ length: 14 }, (_, i) => (
                    <option key={i} value={i + 2}>
                      {i + 2} 秒
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <h4>规划运镜</h4>
            <select
              aria-label="拍摄主体"
              value={target}
              onChange={(e) => choose(e.target.value)}
            >
              {w.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.id} · {e.scale}×
                </option>
              ))}
              {!w.entities.length && <option value="">场景中暂无主体</option>}
            </select>
            <div className="motionList">
              {Object.entries(movements).map(([k, label]) => (
                <button
                  disabled={!subject}
                  className={motion === k ? "selected" : ""}
                  key={k}
                  onClick={() => move(k as Motion)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="pair">
              {shot && (
                <button disabled={!subject} onClick={() => smart(true)}>
                  更新镜头
                </button>
              )}
              <button
                className="primary"
                onClick={() => (subject ? smart() : record(true))}
              >
                <Plus />
                添加镜头
              </button>
            </div>
            <label>
              自由视角 · {f.lens}°
              <input
                aria-label="视场角"
                type="range"
                min="25"
                max="90"
                value={f.lens}
                onChange={(e) =>
                  updateFilm({
                    viewing: false,
                    playing: false,
                    lens: +e.target.value,
                  })
                }
              />
            </label>
            <p>
              拖动画面转向，WASD 移动，V
              切换俯瞰。在时间轴选择位置后自由取景，点击记录机位。
            </p>
            {shot && (
              <div className="pair">
                <button
                  disabled={
                    shot.frames.length < 2 ||
                    !shot.frames.some(
                      (k) => Math.abs(k.time - f.cursor) < 0.007,
                    )
                  }
                  onClick={() =>
                    changeShot(shot.id, {
                      motion: "custom",
                      frames: shot.frames.filter(
                        (k) => Math.abs(k.time - f.cursor) >= 0.007,
                      ),
                    })
                  }
                >
                  移除机位
                </button>
                <button
                  onClick={() => {
                    editShots(shots.filter((s) => s !== shot));
                    showDirector(activeShot());
                  }}
                >
                  <Trash2 />
                  删除镜头
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
