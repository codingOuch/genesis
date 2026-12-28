import {
  poses,
  state,
  patch,
  run,
  say,
  player,
  footprint,
  type World,
  type Op,
} from "./world";
import { height } from "./land";
import { config, request, operation, type Message } from "./connection";

let controller: AbortController | undefined;
export function cancel() {
  controller?.abort();
}

type Exchange = { prompt: string; operations: Op[]; results: unknown[] };
let history: Exchange[] = [],
  lastRevision = -1,
  lastBranch = -1,
  service = "";
const round = (n: number) => Math.round(n * 100) / 100;
const labels: Record<string, string> = {
  generateTerrain: "塑造地形",
  sculptTerrain: "调整地形",
  generateStructure: "建造建筑",
  generateForest: "生成森林",
  createShot: "规划镜头",
  spawnEntity: "生成对象",
  modifyEntity: "调整大小",
  scaleEntity: "缩放对象",
  surroundEntity: "开凿环河",
  removeEntity: "移除对象",
  moveEntity: "移动对象",
  setWeather: "变更天气",
  setTime: "调整时间",
  setSeason: "更换季节",
  setPhysics: "调整物理规则",
  setPlayerAbility: "调整能力",
  createBehavior: "设置行为",
  createRule: "添加规则",
  clearRules: "清除规则",
  setDayCycle: "调整昼夜周期",
  queryWorld: "查询世界",
};
export function worldContext(w: World) {
  const forward = [-Math.sin(player.yaw), -Math.cos(player.yaw)];
  const front = (distance: number) => ({
    x: round(player.x + distance * forward[0]),
    z: round(player.z + distance * forward[1]),
  });
  const heights = [];
  if (!w.blank || w.edits.length) {
    for (let z = -90; z <= 90; z += 15) {
      const row = [];
      for (let x = -90; x <= 90; x += 15) row.push(round(height(x, z, w)));
      heights.push(row);
    }
  }
  const nearby = w.entities
    .map((e) => {
      const pose = poses.get(e.id) ?? e;
      return {
        id: e.id,
        kind: e.kind,
        scale: e.scale,
        mode: e.mode,
        x: round(pose.x),
        z: round(pose.z),
        yaw: round((pose.yaw * 180) / Math.PI),
        footprintRadius: round(footprint(e)),
      };
    })
    .sort(
      (a, b) =>
        Number(b.id === w.focus) - Number(a.id === w.focus) ||
        Math.hypot(a.x - player.x, a.z - player.z) -
          Math.hypot(b.x - player.x, b.z - player.z),
    );
  return {
    player: {
      x: round(player.x),
      y: round(player.y),
      z: round(player.z),
      forward: forward.map(round),
      pitch: round(player.pitch),
      god: state().god,
    },
    suggestedFront: { small: front(10), large: front(42) },
    focus: w.focus ?? null,
    world: {
      ...w,
      entities: nearby.slice(0, 75),
      totalEntities: nearby.length,
      shots: w.shots?.map(({ id, target, motion, ratio, seconds }) => ({
        id,
        target,
        motion,
        ratio,
        seconds,
      })),
    },
    ...(heights.length
      ? { heightRowsZThenXFromMinus90Step15: heights }
      : { flatGroundHeight: 1 }),
  };
}
const instructions = `You are Genesis, an in-game world builder. Read user intent and current state. Every edit must be a native function call. Never describe a change as complete without a call. Use the user's language for clarification. No markdown or JavaScript.
Space is in meters. X east, Z south. Y is up; water level 0. Coordinates must lie in [-92,92]. Use the suggestedFront coordinates for unspecified placement, large for castles. Keep the whole footprint within the map and away from the player. Yaw is in degrees, 0 faces south. Default scale 1. A castle at scale 1 has radius 10 and height 24. Bridges and roads span 16 along X.
Use real IDs, never generate another object to modify one. Focus is the most recently affected object. Resolve pronouns and relative instructions from the latest state and recent successful operations. For water surrounding an existing object use surroundEntity with its ID, clearance 6 unless specified. This river follows its target automatically. For relative size use scaleEntity on that ID, factor 2 doubles all linear dimensions; use modifyEntity only for absolute scale. Do not add extra objects, scenery, or effects unless requested.
Return independent operations together in a single response. Only if you need intermediate results call queryWorld as the last tool and you will receive results and be able to continue. Do not repeat planned operations. A tool response is already staged. Preserve unrelated values for physics changes. Use wander for roaming creatures. Use a day cycle for sunrise/sunset rules.
For requested camera movement, use createShot with the subject's exact ID. If creating a subject then filming it, use id "focus". A shot is a preview. Never claim you rendered a video. Do not stage a camera unless asked.
State (authoritative; current state overrides older actions): `;

export function describe(op: Op, result: any) {
  const a = op.args;
  if (op.name === "createShot")
    return "镜头 " + result + " · " + a.seconds + " 秒";
  if (op.name === "generateStructure")
    return (
      (a.kind === "castle" ? "城堡" : labels[op.name]) +
      " " +
      result +
      " · " +
      a.scale +
      "×"
    );
  if (op.name === "surroundEntity" || typeof result?.anchor === "string")
    return result.anchor + " · 环河半径 " + round(result.r) + " m";
  if (op.name === "scaleEntity" || op.name === "modifyEntity")
    return result.id + " · 当前大小 " + round(result.scale) + "×";
  if (op.name === "moveEntity") return a.id + " · X " + a.x + "  Z " + a.z;
  return labels[op.name] ?? op.name;
}

export async function create(prompt: string) {
  if (state().busy || !prompt.trim()) return false;
  controller = new AbortController();
  const { signal } = controller,
    settings = { ...config };
  const { world: w, revision, version, historyBranch } = state();
  const endpoint = JSON.stringify([settings.url, settings.model]);
  if (
    lastRevision !== revision ||
    lastBranch !== historyBranch ||
    service !== endpoint
  )
    history = [];
  lastRevision = revision;
  lastBranch = historyBranch;
  service = endpoint;
  patch({ busy: true, msg: "正在感知世界…" });
  const ops: Op[] = [],
    results: unknown[] = [];
  const messages: Message[] = [
    { role: "system", content: instructions + JSON.stringify(worldContext(w)) },
    ...history.flatMap<Message>((turn) => [
      { role: "user", content: turn.prompt },
      {
        role: "assistant",
        content:
          "Applied: " +
          turn.operations
            .map((op, i) => describe(op, turn.results[i]))
            .join(", ")
            .slice(0, 1000),
      },
    ]),
    { role: "user", content: prompt },
  ];
  let draft = w,
    reply = "";
  try {
    for (let turn = 0; turn < 6; turn++) {
      const { message } = await request({
        settings,
        signal,
        messages,
        progress: (status) => {
          const safe = status.replace(/[A-Za-z]+/g, (t) => labels[t] ?? t);
          patch({ msg: safe });
        },
      });
      if (!message.tool_calls?.length) {
        reply = message.content || "";
        break;
      }
      messages.push(message);
      let more = false;
      for (const call of message.tool_calls) {
        const op = operation(call);
        const result = run([op], draft, false);
        draft = result.world;
        if (op.name === "queryWorld") more = true;
        else {
          ops.push(op);
          results.push(result.results[0]);
        }
        if (ops.length > 100) throw Error("操作过多，请拆分指令");
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result.results[0]),
        });
        patch({
          msg: more
            ? "已查询世界，正在继续规划…"
            : "正在执行 · " + labels[op.name],
        });
      }
      if (!more) break;
      if (turn === 5) throw Error("规划过长，请拆分指令");
    }
    if (signal.aborted) throw Error("已取消");
    if (state().version !== version || state().revision !== revision)
      throw Error("世界已更改，请重新发送指令");
    if (!ops.length) {
      say("未修改世界 · " + (reply || "模型未返回工具调用").slice(0, 145));
      return false;
    }
    run(ops);
    history = [...history, { prompt, operations: ops, results }].slice(-5);
    const details = ops
      .slice(0, 3)
      .map((op, i) => describe(op, results[i]))
      .join(" ｜ ");
    say((ops.length > 1 ? "已完成 " + ops.length + " 步 · " : "") + details);
    return true;
  } catch (e) {
    say(signal.aborted ? "已取消" : "未修改世界 · " + (e as Error).message);
    return false;
  } finally {
    controller = undefined;
    patch({ busy: false });
  }
}
