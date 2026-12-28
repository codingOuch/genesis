export type Entity = {
  id: string;
  kind: string;
  x: number;
  z: number;
  scale: number;
  mode: string;
  yaw: number;
  count?: number;
  radius?: number;
};
export type Land = {
  seed: number;
  // Preserve the underlying height field when switching the studio backdrop.
  // Old saves have a procedural valley, new worlds start on level ground.
  blank?: boolean;
  backdrop?: "studio" | "meadow";
  edits: {
    x: number;
    z: number;
    r: number;
    h: number;
    kind: string;
    anchor?: string;
    clearance?: number;
  }[];
};
export function isStudio(land: Land) {
  return land.backdrop ? land.backdrop === "studio" : !!land.blank;
}
export function random(s: number) {
  return () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296;
}
export const river = (z: number) => -8 - 8 * Math.sin(z * 0.077 + 0.1);
export const path = (z: number) => 4 * Math.sin((z - 20) * 0.19) - 1;
export const clamp = (v: number) => Math.max(0, Math.min(1, v));
export function height(x: number, z: number, l: Land) {
  const { sin, cos, exp, hypot } = Math,
    d = Math.abs(x - river(z)),
    t = l.seed * 0.01;
  let h = 1;
  if (!l.blank) {
    h =
      1.25 +
      0.43 * sin(x * 0.5 + t) * cos(z * 0.38) +
      0.25 * sin(x * 0.85 + z * 0.37) +
      1.25 * sin(x * 0.14 + z * 0.08);
    h +=
      8 * exp(-((x - 3) ** 2 + (z - 28) ** 2) / 340) +
      7 * exp(-((x - 20) ** 2 + (z + 39) ** 2) / 410) +
      4 * exp(-((x + 29) ** 2 + (z + 13) ** 2) / 180);
    h +=
      clamp((hypot(x, z) - 43) / 36) *
      (10 +
        5 * sin(x * 0.12) +
        4 * cos(z * 0.17) +
        2 * sin(x * 0.31 + z * 0.23));
    h = h * clamp((d - 3.4) / 6) - 1.5 * clamp((5 - d) / 2);
  }
  for (const a of l.edits) {
    let q = hypot(x - a.x, z - a.z) / a.r;
    if (q > 1.5) continue;
    let f = clamp((1 - q) * 3);
    switch (a.kind) {
      case "river":
        h += (-1.6 - h) * clamp(1.6 - (Math.abs(q - 1) * a.r) / 3);
        break;
      case "lake":
      case "ocean":
        h += (-3 - h) * f;
        break;
      case "island":
        h += ((q < 0.68 ? 3 : -2) - h) * f;
        break;
      case "plain":
        h += (2 - h) * f;
        break;
      case "canyon":
        h -=
          Math.abs(a.h) *
          f *
          clamp(1 - Math.abs(x - a.x + sin(z * 0.3) * 2) / 5);
        break;
      default:
        h += a.h * clamp(1 - q * q) ** 2;
    }
  }
  return h;
}
