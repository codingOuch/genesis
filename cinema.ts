import * as T from "three";
import type { Entity } from "./land";
import { height } from "./land";
import type { World } from "./world";

export const movements = {
  orbit: "环绕",
  push: "推进",
  pull: "拉远",
  crane: "升起",
  locked: "固定",
};
export type Motion = keyof typeof movements;
export const ratios = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
export type Ratio = keyof typeof ratios;
export interface Frame {
  time: number;
  position: [number, number, number];
  rotation: [number, number, number, number];
  fov: number;
}
export interface Shot {
  id: string;
  seconds: number;
  ratio: Ratio;
  motion: Motion | "custom";
  target?: string;
  frames: Frame[];
  prompt: string;
}
export function readFrame(cam: T.PerspectiveCamera, time: number): Frame {
  return {
    time,
    position: cam.position.toArray(),
    rotation: cam.quaternion.toArray(),
    fov: cam.fov,
  };
}
const startQ = new T.Quaternion(),
  endQ = new T.Quaternion();
export function poseAt(
  cam: T.PerspectiveCamera,
  frames: Frame[],
  time: number,
) {
  if (!frames.length) return;
  const end = frames.findIndex((k) => k.time >= time);
  const j = end < 0 ? frames.length - 1 : end;
  const i = Math.max(0, j - 1),
    a = frames[i],
    b = frames[j];
  const t =
    i === j ? 1 : T.MathUtils.clamp((time - a.time) / (b.time - a.time), 0, 1);
  const before = frames[Math.max(0, i - 1)],
    after = frames[Math.min(frames.length - 1, j + 1)];
  // Cubic Hermite interpolation honours unequal intervals on the shot timeline.
  for (let axis = 0; axis < 3; axis++) {
    const start = a.position[axis],
      finish = b.position[axis];
    const tangentA =
      ((finish - before.position[axis]) * (b.time - a.time)) /
      (b.time - before.time || 1);
    const tangentB =
      ((after.position[axis] - start) * (b.time - a.time)) /
      (after.time - a.time || 1);
    cam.position.setComponent(
      axis,
      start +
        (finish - start) * t * t * (3 - 2 * t) +
        t * (t - 1) * ((t - 1) * tangentA + t * tangentB),
    );
  }
  cam.quaternion.slerpQuaternions(
    startQ.fromArray(a.rotation),
    endQ.fromArray(b.rotation),
    t,
  );
  cam.fov = T.MathUtils.lerp(a.fov, b.fov, t);
}
function dimensions(e: Entity) {
  const [r, h] = (
    {
      castle: [10, 24.5],
      house: [4, 6],
      tree: [1.4, 5],
      knight: [0.6, 2],
      villager: [0.6, 2],
      deer: [1, 2],
      wall: [5, 5],
      bridge: [8.5, 2],
      road: [8.5, 0.15],
      dragon: [2, 4],
      cave: [6, 6],
      forest: [1, 6],
    } as Record<string, number[]>
  )[e.kind] ?? [1, 1.5];
  return [e.radius ?? r * e.scale, h * e.scale];
}
// Find a camera distance that contains the ground and silhouette in both axes.
// The near rim projects lower than the far rim for an elevated camera.
function fit(
  radius: number,
  size: number,
  h: number,
  pitch: number,
  aspect: number,
  castle: boolean,
) {
  const tan = Math.tan(Math.PI / 8) * 0.88;
  const sin = Math.sin(pitch),
    cos = Math.cos(pitch);
  const rings = [
    [radius, 0],
    [size, castle ? h * 0.54 : h],
    [castle ? size * 0.1 : size, h],
  ];
  let high = -Infinity,
    low = Infinity;
  for (const [r, y] of rings) {
    high = Math.max(
      high,
      y * (cos + tan * sin) + r * Math.abs(sin - tan * cos),
    );
    low = Math.min(low, y * (cos - tan * sin) - r * (sin + tan * cos));
  }
  const elevation = Math.max(0, Math.min(h * 0.48, (high + low) / (2 * cos)));
  let distance = 3;
  for (const [r, y] of rings) {
    const dy = y - elevation;
    distance = Math.max(
      distance,
      dy * sin + r * Math.hypot(1 / (tan * aspect), cos),
      dy * (sin + cos / tan) + r * Math.abs(cos - sin / tan),
      dy * (sin - cos / tan) + r * (cos + sin / tan),
    );
  }
  return { elevation, distance };
}
export function planShot(
  w: World,
  entity: Entity,
  motion: Motion,
  seconds: number,
  ratio: Ratio,
  prompt: string,
): Omit<Shot, "id"> {
  const camera = new T.PerspectiveCamera(45, ratios[ratio], 0.06, 520);
  const { x, z } = entity;
  const [size, h] = dimensions(entity);
  const r = Math.max(
    size,
    (w.edits.find((a) => a.anchor === entity.id)?.r ?? -4) + 4,
  );
  const y = height(x, z, w);
  const frames: Frame[] = [];
  const count = motion === "locked" ? 1 : 8;
  for (let i = 0; i <= count; i++) {
    const t = i / count,
      s = t * t * (3 - 2 * t);
    const theta = entity.yaw + (motion === "orbit" ? 0.74 - 1.42 * s : 0.32);
    const pitch =
      motion === "crane"
        ? 0.1 + 1.01 * s
        : motion === "orbit"
          ? 0.52 + 0.13 * s
          : 0.31;
    const fitView = fit(
      r,
      size,
      h,
      pitch,
      ratios[ratio],
      entity.kind === "castle",
    );
    const aim = new T.Vector3(x, y + fitView.elevation, z);
    const distance =
      fitView.distance *
      (motion === "push"
        ? 1.48 - 0.48 * s
        : motion === "pull"
          ? 1 + 0.48 * s
          : 1);
    camera.position
      .set(
        Math.cos(pitch) * Math.sin(theta),
        Math.sin(pitch),
        Math.cos(pitch) * Math.cos(theta),
      )
      .multiplyScalar(Math.min(360, distance))
      .add(aim);
    camera.lookAt(aim);
    frames.push(readFrame(camera, t));
  }
  return { target: entity.id, motion, seconds, ratio, frames, prompt };
}
export function reframe(w: World, shot: Shot, ratio = shot.ratio): Shot {
  const entity = w.entities.find((e) => e.id === shot.target);
  if (!entity || shot.motion === "custom") return { ...shot, ratio };
  return {
    id: shot.id,
    ...planShot(w, entity, shot.motion, shot.seconds, ratio, shot.prompt),
  };
}
export function insertFrame(shot: Shot, frame: Frame): Shot {
  const keys = shot.frames.filter((k) => Math.abs(k.time - frame.time) > 0.007);
  if (keys.length >= 32) throw Error("每个镜头最多记录 32 个机位");
  return {
    ...shot,
    motion: "custom",
    frames: [...keys, frame].sort((a, b) => a.time - b.time),
  };
}
