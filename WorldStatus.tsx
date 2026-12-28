import { useEffect, useState } from "react";
import {
  listSaveSlots,
  SAVE_SLOTS,
  selectSaveSlot,
  ui,
  type SaveInfo,
} from "./world";

const weatherNames: Record<string, string> = {
  clear: "晴",
  fog: "雾",
  rain: "雨",
  snow: "雪",
};
export const weatherName = (weather: string) =>
  weatherNames[weather] ?? weather;
export function SaveSlots() {
  const active = ui((s) => s.saveSlot);
  const [infos, setInfos] = useState<(SaveInfo | null)[] | undefined>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    listSaveSlots().then(
      (values) => {
        if (alive) setInfos(values);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="save-slots">
      <p>存档位置 · 选择后，保存与读档均使用该位置</p>
      <div className="slot-grid" aria-label="存档位置">
        {SAVE_SLOTS.map((slot, i) => {
          const info = infos?.[i];
          return (
            <button
              key={slot}
              title={`选择存档 ${slot}`}
              aria-pressed={active === slot}
              onClick={() => selectSaveSlot(slot)}
            >
              <strong>存档 {slot}</strong>
              <span>
                {failed
                  ? "不可读取"
                  : !infos
                    ? "加载中"
                    : info
                      ? `${info.entities} 对象 · ${info.shots} 镜头`
                      : "空"}
              </span>
              {info && (
                <span>
                  {info.savedAt
                    ? new Date(info.savedAt).toLocaleDateString()
                    : "原有存档"}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function WorldRules() {
  const rules = ui((s) => s.world.rules);
  const elapsed = ui((s) => Math.floor(s.world.simulationSeconds ?? 0));
  const length = ui((s) => s.world.dayLength);
  const weather = ui((s) => s.world.weather);
  return (
    <details className="world-rules">
      <summary>
        世界法则 · {rules.length} 条 · {weatherName(weather)}
      </summary>
      <p>{length ? `${length} 秒走完一天` : "昼夜周期暂停"}</p>
      {rules.length ? (
        <ol>
          {rules.map((rule, i) => {
            const label =
              rule.trigger === "interval"
                ? `每 ${rule.interval} 秒`
                : rule.trigger === "sunrise"
                  ? "每次日出（06:00）"
                  : "每次日落（18:00）";
            const countdown =
              rule.trigger === "interval"
                ? Math.max(
                    0,
                    Math.ceil(
                      rule.interval -
                        (Math.max(0, elapsed - (rule.startsAt ?? 0)) %
                          rule.interval),
                    ),
                  )
                : null;
            return (
              <li key={i}>
                {label} → {weatherName(rule.weather)}
                {countdown !== null && ` · 约 ${countdown} 秒后`}{" "}
                {rule.trigger !== "interval" && !length && " · 等待昼夜开启"}
              </li>
            );
          })}
        </ol>
      ) : (
        <p>
          例如输入「让一天持续 30
          秒，每到日落就下雪」。世界会自动执行，不必再次发送指令。
        </p>
      )}
    </details>
  );
}
