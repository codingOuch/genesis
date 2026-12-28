import { create } from "zustand";
import Ajv from "ajv";
import { get, set } from "idb-keyval";
import { random, height, type Entity, type Land } from "./land";
import { planShot, reframe, type Shot } from "./cinema";
import { advanceClock, type Rule } from "./simulation";
export const poses = new Map<string, { x: number; z: number; yaw: number }>();
const spawn = { x: 0, z: 24, y: 1.9, yaw: 0, pitch: 0 };
export const player = { ...spawn };
export type World = Land & {
  entities: Entity[];
  shots?: Shot[];
  time: number;
  weather: string;
  season: string;
  gravity: number;
  speed: number;
  fly: boolean;
  rules: Rule[];
  dayLength: number;
  simulationSeconds?: number;
  seq: number;
  focus?: string;
};
const base: World = {
  seed: 42,
  blank: true,
  edits: [],
  entities: [],
  shots: [],
  time: 8.5,
  weather: "clear",
  season: "summer",
  gravity: 18,
  speed: 5,
  fly: false,
  rules: [],
  dayLength: 0,
  simulationSeconds: 0,
  seq: 100,
};
export const SAVE_SLOTS = [1, 2, 3] as const;
export type SaveSlot = (typeof SAVE_SLOTS)[number];
function readSaveSlot(): SaveSlot {
  try {
    const slot = Number(localStorage.getItem("genesis.activeSlot"));
    if (slot === 2 || slot === 3) return slot;
  } catch {
    /* Storage may be disabled. */
  }
  return 1;
}
export const ui = create(() => ({
  world: base,
  god: false,
  msg: "",
  busy: false,
  ready: false,
  config: false,
  revision: 0,
  version: 0,
  historyBranch: 0,
  saveSlot: readSaveSlot(),
}));
export const state = ui.getState,
  patch = ui.setState;
let timer: number;
export function say(msg: string) {
  clearTimeout(timer);
  patch({ msg });
  timer = window.setTimeout(() => {
    if (!state().busy) patch({ msg: "" });
  }, 5000);
}
const num = (minimum: number, maximum: number) => ({
    type: "number",
    minimum,
    maximum,
  }),
  choice = (s: string) => ({ type: "string", enum: s.split(" ") });
const pos = { x: num(-92, 92), z: num(-92, 92) },
  scale = num(0.25, 4),
  id = { type: "string", maxLength: 48 },
  mode = choice("idle wander patrol follow"),
  weather = choice("clear fog rain snow"),
  size = { ...pos, radius: num(3, 85) },
  count = { type: "integer", minimum: 1, maximum: 100 };
const specs: Record<string, any> = {
  generateTerrain: {
    ...size,
    kind: choice("plain mountain canyon island lake ocean river cave"),
    height: num(1, 40),
  },
  sculptTerrain: { ...size, height: num(-35, 35) },
  spawnEntity: {
    ...pos,
    kind: choice("tree rock flower grass knight villager deer dragon"),
    count,
    scale,
    mode,
  },
  generateStructure: {
    ...pos,
    kind: choice("castle house wall bridge road cave"),
    scale,
    yaw: num(-360, 360),
  },
  generateForest: { ...size, count, scale },
  createShot: {
    id,
    motion: choice("orbit push pull crane locked"),
    seconds: { type: "integer", minimum: 2, maximum: 15 },
    ratio: choice("16:9 9:16 1:1"),
    prompt: { type: "string", minLength: 1, maxLength: 800 },
  },
  modifyEntity: { id, scale },
  scaleEntity: { id, factor: num(0.1, 10) },
  surroundEntity: { id, kind: choice("river"), clearance: num(4, 28) },
  removeEntity: { id },
  moveEntity: { id, ...pos },
  setWeather: { weather },
  setTime: { hour: num(0, 24) },
  setSeason: { season: choice("spring summer autumn winter") },
  setPhysics: { gravity: num(0, 60), speed: num(1, 24) },
  setPlayerAbility: { fly: { type: "boolean" } },
  createBehavior: { id, mode },
  createRule: {
    trigger: choice("interval sunrise sunset"),
    interval: num(5, 3600),
    weather,
  },
  clearRules: {},
  setDayCycle: {
    seconds: { anyOf: [{ type: "number", enum: [0] }, num(30, 3600)] },
  },
  queryWorld: { ...pos },
};
const descriptions: Record<string, string> = {
  createShot:
    "Stage a camera shot of the entity with this ID, or id=focus for the last created object. Creates an editable 3D camera path only. No rendering or payment. Default 5 seconds, 16:9. Include a short visual video prompt.",
  generateTerrain:
    "Edit a circular area. River is a moat centered here. Mountain adds height. Cave creates a walkable rock tunnel.",
  sculptTerrain:
    "Raise or lower land smoothly. Height is a signed displacement in meters.",
  generateStructure:
    "Place one structure. Yaw in degrees, 0 faces south. Road and bridge span 16 meters east to west at scale 1.",
  generateForest:
    "Distribute count trees over a disk, radius in meters. Returns the group ID.",
  spawnEntity:
    "Spawn one or more objects clustered here. Use idle for static objects and wander for roaming creatures.",
  createRule:
    "Change weather on schedule. Interval is in seconds and ignored for sunrise and sunset.",
  queryWorld:
    "Sample the terrain height at x,z and read world state. Water surface is at 0.",
  modifyEntity:
    "Set absolute scale for an existing ID, relative to its original asset.",
  scaleEntity:
    "Multiply an existing object's current linear size by factor. Use factor 2 for double size. Keeps attached landscape in sync.",
  surroundEntity:
    "Create a circular river around the specified existing entity. Clearance is the distance in metres from its outer edge to the river centerline. Use 6 by default. Attached river follows movement and scaling.",
  setPhysics:
    "Set positive downward gravity magnitude and walking speed. Preserve unspecified values from world.",
  setDayCycle:
    "Set the duration of one full day in seconds. Use 0 to pause, otherwise at least 30.",
};
export const tools = Object.entries(specs).map(([name, properties]) => ({
  type: "function",
  function: {
    name,
    description: descriptions[name] ?? name,
    strict: true,
    parameters: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  },
}));
const ajv = new Ajv(),
  validators = new Map(
    tools.map((t) => [t.function.name, ajv.compile(t.function.parameters)]),
  );
const past: World[] = [],
  future: World[] = [];
function commit(world: World) {
  past.push(state().world);
  if (past.length > 50) past.shift();
  future.length = 0;
  patch((s) => ({ world, version: s.version + 1 }));
}
export function undo(redo = false) {
  const a = redo ? future : past,
    b = redo ? past : future,
    w = a.pop();
  if (!w) return say("没有更多记录");
  b.push(state().world);
  patch((s) => ({
    world: w,
    version: s.version + 1,
    historyBranch: s.historyBranch + 1,
  }));
  say(redo ? "已重做" : "已撤销");
}
export type Op = { name: string; args: Record<string, any> };
export function validateOperation(op: Op) {
  const valid = validators.get(op.name);
  if (!valid) throw Error("未知世界操作 " + op.name.slice(0, 50));
  if (!valid(op.args)) {
    const cause = valid.errors?.[0];
    throw Error(
      "参数无效 " +
        op.name +
        (cause ? " · " + cause.instancePath + " " + cause.message : ""),
    );
  }
}
export function footprint(e: Entity) {
  if (e.kind === "forest") return e.radius ?? 5;
  return (
    e.scale *
      (
        {
          castle: 10,
          house: 4,
          bridge: 8.5,
          road: 8.5,
          wall: 5.1,
          cave: 6,
          tree: 1.5,
        } as Record<string, number>
      )[e.kind] || e.scale
  );
}
function attachRiver(w: World, e: Entity, clearance: number) {
  const r = footprint(e) + clearance;
  if (Math.max(Math.abs(e.x), Math.abs(e.z)) + r + 4 > 104)
    throw Error("环河超出世界边界，请先将目标向中心移动");
  const next = {
    kind: "river",
    x: e.x,
    z: e.z,
    r,
    h: 2,
    anchor: e.id,
    clearance,
  };
  const index = w.edits.findIndex(
    (a) => a.kind === "river" && a.anchor === e.id,
  );
  w.edits =
    index === -1
      ? [...w.edits, next]
      : w.edits.map((a, i) => (i === index ? next : a));
  w.focus = e.id;
  return next;
}
export function run(ops: Op[], source = state().world, apply = true) {
  let w = { ...source },
    results: any[] = [];
  if (ops.length > 100) throw Error("批次过大");
  for (const { name, args: a } of ops) {
    validateOperation({ name, args: a });
    const { x, z, kind, scale = 1, mode = "idle", id } = a;
    const add = (k: string, X = x, Z = z) => {
      const e = {
        kind: k,
        x: X,
        z: Z,
        scale,
        mode,
        id: k + ++w.seq,
        yaw: ((a.yaw || 0) * Math.PI) / 180,
        count: a.count,
        radius: a.radius,
      };
      w.entities = [...w.entities, e];
      w.focus = e.id;
      return e.id;
    };
    let result: any = "ok";
    switch (name) {
      case "generateTerrain":
      case "sculptTerrain":
        if (kind === "cave") result = add("cave");
        else if (
          kind === "river" &&
          w.entities.some(
            (e) => e.kind === "castle" && Math.hypot(x - e.x, z - e.z) < 0.25,
          )
        ) {
          const e = w.entities.find(
            (e) => e.kind === "castle" && Math.hypot(x - e.x, z - e.z) < 0.25,
          )!;
          result = attachRiver(w, e, Math.max(5, a.radius - footprint(e)));
        } else
          w.edits = [
            ...w.edits,
            { x, z, r: a.radius, h: a.height, kind: kind || "sculpt" },
          ];
        break;
      case "spawnEntity": {
        result = [];
        const rand = random(w.seq);
        for (let i = 0; i < a.count; i++) {
          const d = Math.sqrt(i) * 2.3 * scale,
            t = i * 2.4 + rand() * 0.2;
          result.push(
            add(
              kind,
              Math.min(98, Math.max(-98, x + d * Math.cos(t))),
              Math.min(98, Math.max(-98, z + d * Math.sin(t))),
            ),
          );
        }
        break;
      }
      case "generateStructure":
        result = add(kind);
        break;
      case "generateForest":
        result = add("forest");
        break;
      case "createShot": {
        const subject = w.entities.find(
          (e) => e.id === (id === "focus" ? w.focus : id),
        );
        if (!subject) throw Error("请先指定片场中的拍摄对象");
        const shot = {
          id: "shot" + ++w.seq,
          ...planShot(
            w,
            { ...subject, ...poses.get(subject.id) },
            a.motion,
            a.seconds,
            a.ratio,
            a.prompt,
          ),
        };
        w.shots = [...(w.shots ?? []), shot];
        w.focus = subject.id;
        result = shot.id;
        break;
      }
      case "surroundEntity": {
        const target = w.entities.find((e) => e.id === id);
        if (!target) throw Error("找不到 " + id);
        result = attachRiver(w, target, a.clearance);
        break;
      }
      case "modifyEntity":
      case "scaleEntity":
      case "moveEntity":
      case "removeEntity":
      case "createBehavior": {
        const original = w.entities.find((e) => e.id === id);
        if (!original) throw Error("找不到 " + id);
        const next =
          name === "scaleEntity"
            ? { ...original, scale: original.scale * a.factor }
            : { ...original, ...a };
        if (next.scale < 0.25 || next.scale > 4)
          throw Error("缩放后应在 0.25 到 4 倍之间");
        w.entities =
          name === "removeEntity"
            ? w.entities.filter((e) => e.id !== id)
            : w.entities.map((e) => (e.id !== id ? e : next));
        if (name === "removeEntity") {
          if (w.edits.some((e) => e.anchor === id))
            w.edits = w.edits.filter((e) => e.anchor !== id);
          if (w.focus === id) w.focus = w.entities.at(-1)?.id;
        } else {
          const river = w.edits.find(
            (a) => a.anchor === id && a.kind === "river",
          );
          if (river) attachRiver(w, next, river.clearance ?? 6);
          w.focus = id;
          result = next;
        }
        break;
      }
      case "setTime":
        w.time = a.hour % 24;
        break;
      case "setDayCycle":
        w.dayLength = a.seconds;
        break;
      case "createRule":
        w.rules = [
          ...w.rules,
          { ...(a as Rule), startsAt: w.simulationSeconds ?? 0 },
        ];
        break;
      case "clearRules":
        w.rules = [];
        break;
      case "queryWorld":
        result = {
          height: height(x, z, w),
          player,
          livePositions: Object.fromEntries(poses),
          ...w,
        };
        break;
      default:
        Object.assign(w, a);
    }
    results.push(result);
  }
  if (
    w.shots?.length &&
    (source.entities !== w.entities || source.edits !== w.edits)
  ) {
    w.shots = w.shots.map((shot) => {
      if (!shot.target) return shot;
      const subject = w.entities.find((e) => e.id === shot.target);
      // Keep a removed subject's last composition available as a manual shot.
      if (!subject) return { ...shot, target: undefined, motion: "custom" };
      if (
        subject === source.entities.find((e) => e.id === shot.target) &&
        w.edits === source.edits
      )
        return shot;
      return reframe(w, shot);
    });
  }
  if (
    w.entities.length > 750 ||
    (w.shots?.length ?? 0) > 32 ||
    w.rules.length > 32 ||
    w.edits.length > 120 ||
    w.entities.reduce(
      (n, e) =>
        n + (e.kind === "forest" ? e.count! : e.kind === "castle" ? 100 : 1),
      0,
    ) > 2200
  )
    throw Error("已达到世界容量上限");
  if (apply && ops.some((o) => o.name !== "queryWorld")) commit(w);
  return { world: w, results };
}
export function editShots(shots: Shot[]) {
  if (shots.length > 32) throw Error("每个世界最多保存 32 个镜头");
  commit({ ...state().world, shots });
}
// Slot 1 deliberately retains the legacy IndexedDB key; no migration or
// overwrite of an existing save is necessary when upgrading.
const slotKey = (slot: SaveSlot) =>
  slot === 1 ? "genesis1" : `genesis.slot.${slot}`;
export function selectSaveSlot(slot: SaveSlot) {
  if (!SAVE_SLOTS.includes(slot)) return;
  patch({ saveSlot: slot });
  try {
    localStorage.setItem("genesis.activeSlot", String(slot));
  } catch {
    /* optional */
  }
}
type SaveData = {
  world: World;
  player: typeof player;
  poses: typeof poses;
  savedAt?: number;
};
export type SaveInfo = {
  slot: SaveSlot;
  savedAt?: number;
  entities: number;
  shots: number;
};
export async function listSaveSlots(): Promise<(SaveInfo | null)[]> {
  return Promise.all(
    SAVE_SLOTS.map(async (slot) => {
      const data = await get<SaveData>(slotKey(slot));
      if (!data?.world) return null;
      return {
        slot,
        savedAt: data.savedAt,
        entities: data.world.entities.length,
        shots: data.world.shots?.length ?? 0,
      };
    }),
  );
}
export async function save() {
  const { saveSlot, world } = state();
  try {
    await set(
      slotKey(saveSlot),
      structuredClone({ world, player, poses, savedAt: Date.now() }),
    );
    say(`世界已保存到本机 · 存档 ${saveSlot}`);
    return true;
  } catch {
    say("存档失败，请检查浏览器存储权限");
    return false;
  }
}
export async function restore() {
  const slot = state().saveSlot;
  let data: SaveData | undefined;
  try {
    data = await get<SaveData>(slotKey(slot));
  } catch {
    say("读档失败，请检查浏览器存储权限");
    return false;
  }
  if (!data?.world) {
    say(`存档 ${slot} 暂无存档`);
    return false;
  }
  poses.clear();
  data.poses?.forEach((v, k) => poses.set(k, v));
  Object.assign(player, data.player);
  // Undo history belongs to the current editing session, not another slot.
  past.length = 0;
  future.length = 0;
  patch((s) => ({
    world: data!.world,
    revision: s.revision + 1,
    version: s.version + 1,
    historyBranch: s.historyBranch + 1,
    god: false,
  }));
  say(`已恢复存档 ${slot}`);
  return true;
}
export function reset() {
  poses.clear();
  Object.assign(player, spawn);
  commit(base);
  patch({ revision: state().revision + 1, god: false });
}
export function tick(dt: number) {
  const w = state().world;
  const next = advanceClock(w, dt);
  if (next !== w) patch({ world: next });
}
