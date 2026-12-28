import {
  poses,
  state,
  patch,
  run,
  resolveTarget,
  say,
  player,
  footprint,
  type World,
  type Op,
} from "./world";
import { height, isStudio } from "./land";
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
  setBackdrop: "切换场景背景",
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
// Keep dense scenes usable on local models. Pin the active subject and a
// representative of each kind so hundreds of trees cannot hide a castle.
function objectsNear(w: World, point: { x: number; z: number }, query = false) {
  const nearby = w.entities
    .map((e) => {
      const pose = poses.get(e.id) ?? e;
      return {
        id: e.id,
        kind: e.kind,
        scale: e.scale,
        mode: e.mode,
        count: e.count,
        x: round(pose.x),
        z: round(pose.z),
        yaw: round((pose.yaw * 180) / Math.PI),
        footprintRadius: round(footprint(e)),
      };
    })
    .sort(
      (a, b) =>
        (!query && Number(b.id === w.focus) - Number(a.id === w.focus)) ||
        Math.hypot(a.x - point.x, a.z - point.z) -
          Math.hypot(b.x - point.x, b.z - point.z),
    );
  if (query) return nearby.slice(0, 10);
  if (nearby.length <= 24) return nearby;
  const kinds = new Set<string>();
  const featured = nearby.filter((e) => {
    if (kinds.has(e.kind)) return false;
    kinds.add(e.kind);
    return true;
  });
  return [...new Set([...featured, ...nearby])].slice(0, 24);
}
function editsNear(w: World, x: number, z: number, limit: number) {
  if (w.edits.length <= limit) return w.edits;
  return w.edits
    .slice()
    .sort(
      (a, b) =>
        Number(!!w.focus && b.anchor === w.focus) -
          Number(!!w.focus && a.anchor === w.focus) ||
        Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z),
    )
    .slice(0, limit);
}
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
  const entities = objectsNear(w, player);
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
      backdrop: isStudio(w) ? "studio" : "meadow",
      blank: isStudio(w),
      entities,
      totalEntities: w.entities.length,
      edits: editsNear(w, player.x, player.z, 12),
      totalEdits: w.edits.length,
      rules: w.rules.slice(-8),
      totalRules: w.rules.length,
      totalShots: w.shots?.length ?? 0,
      shots: w.shots
        ?.slice(-6)
        .map(({ id, target, motion, ratio, seconds }) => ({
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
Return all requested operations together in a single response if possible. If you need intermediate results call queryWorld as the last tool. When you receive tool results, the corresponding changes are already staged. Call tools for any remaining requested steps only. If all changes have been staged, reply with "OK". Never repeat staged actions. Preserve unrelated values for physics changes. Use wander for roaming creatures. Use a day cycle for sunrise/sunset rules.
Calls execute in order. To reference a subject you just created in the same batch, use id "focus" in any tool, including surroundEntity and createShot. It follows the most recently affected entity. Never guess new IDs.
For requested camera movement, use createShot with the subject's exact ID or "focus". A shot is a preview. Never claim you rendered a video. Do not stage a camera unless asked. Use setBackdrop for requests to change the global background between a white studio and an outdoor grassy landscape. Preserve the current backdrop for ordinary object edits.
State (authoritative; current state overrides older actions): `;

export function describe(op: Op, result: any) {
  const a = op.args;
  if (op.name === "setBackdrop")
    return a.backdrop === "studio" ? "白模片场" : "山野草甸";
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
  if (op.name === "moveEntity") return result.id + " · X " + a.x + "  Z " + a.z;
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
  // Present the ledger as data. Replaying status text in the assistant role
  // can teach small models to imitate a receipt instead of calling a tool.
  const recent = history.map(({ prompt, operations, results }) => ({
    request: prompt.slice(0, 200),
    completed: operations.slice(0, 6).map((op, i) => ({
      tool: op.name,
      id: op.args.id,
      result: describe(op, results[i]),
    })),
  }));
  const messages: Message[] = [
    { role: "system", content: instructions + JSON.stringify(worldContext(w)) },
    {
      role: "user",
      content: recent.length
        ? "Completed history for reference only. Do not repeat these actions.\n" +
          JSON.stringify(recent) +
          "\nCurrent request:\n" +
          prompt
        : prompt,
    },
  ];
  let draft = w,
    reply = "",
    useDefaultReasoning = false;
  try {
    for (let turn = 0; turn < 6; turn++) {
      const { message, quick } = await request({
        settings,
        useDefaultReasoning,
        signal,
        messages,
        progress: (status) => {
          const safe = status.replace(/[A-Za-z]+/g, (t) => labels[t] ?? t);
          patch({ msg: safe });
        },
      });
      if (!message.tool_calls?.length) {
        // Only retry a first-round text reply from the opt-in local fast path.
        // Nothing has been applied, and a clarification can still remain text.
        if (turn === 0 && quick) {
          useDefaultReasoning = true;
          patch({ msg: "本机模型未调用工具，正在重新规划…" });
          continue;
        }
        reply = message.content || "";
        break;
      }
      messages.push(message);
      let more = false;
      const previous = ops.length;
      for (const call of message.tool_calls) {
        const op = resolveTarget(operation(call), draft);
        // A local model may resend its previous round after a tool response.
        // Never apply an identical edit twice because of that replay.
        const duplicate =
          quick &&
          ops
            .slice(0, previous)
            .some(
              (prior) =>
                prior.name === op.name &&
                Object.keys(op.args).every(
                  (key) => prior.args[key] === op.args[key],
                ),
            );
        if (duplicate) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: "Already staged.",
          });
          continue;
        }
        const result = run([op], draft, false);
        draft = result.world;
        if (op.name === "queryWorld") more = true;
        else {
          ops.push(op);
          results.push(result.results[0]);
        }
        if (ops.length > 100) throw Error("操作过多，请拆分指令");
        // The engine's query result includes the full save including camera
        // keyframes. Only pass the local observation back to the model.
        const value =
          op.name === "queryWorld"
            ? {
                height: result.results[0].height,
                x: op.args.x,
                z: op.args.z,
                focus: draft.focus ?? null,
                entities: objectsNear(
                  draft,
                  { x: op.args.x, z: op.args.z },
                  true,
                ),
                edits: editsNear(draft, op.args.x, op.args.z, 5),
                totalEntities: draft.entities.length,
              }
            : result.results[0];
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(value),
        });
        patch({
          msg: more
            ? "已查询世界，正在继续规划…"
            : "正在执行 · " + labels[op.name],
        });
      }
      if (!more && (!quick || ops.length === previous)) break;
      if (!more) patch({ msg: "已规划 " + ops.length + " 步，正在核对指令…" });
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
      .slice(0, 4)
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
