import { height, random, river, path, type Land } from "./land";
import { Color } from "three";
type Tile = {
  key: string;
  signature: string;
  i: number;
  j: number;
  edits: Land["edits"];
};
self.onmessage = ({
  data,
}: {
  data: {
    seed: number;
    season: string;
    tasks: Tile[];
    blank: boolean;
    studio: boolean;
  };
}) => {
  for (const { i, j, edits, key, signature } of data.tasks) {
    const l = {
      seed: data.seed,
      edits,
      season: data.season,
      blank: data.blank,
    };
    const rand = random(l.seed + 719 * i + 1543 * j),
      winter = l.season === "winter";
    const v: number[] = [],
      c: number[] = [],
      items: number[][] = [];
    const pt = (x: number, z: number) => [x, height(x, z, l), z];
    const sand = new Color("#efd49a");
    const bank = new Color();
    const pureStudio = data.studio && edits.every((e) => e.kind === "river");
    function face(a: number[], b: number[], d: number[]) {
      const h = (a[1] + b[1] + d[1]) / 3,
        s = Math.max(a[1], b[1], d[1]) - Math.min(a[1], b[1], d[1]),
        x = a[0],
        z = a[2];
      const road =
        !l.blank && z > -10 && z < 40 && Math.abs(x - path(z)) < 1.35;
      const col = pureStudio
        ? new Color(0xffffff).multiplyScalar(
            Math.min(1, Math.max(0.58, 0.78 + h * 0.22)),
          )
        : data.studio && Math.abs(h - 1) < 0.001 && s < 0.001
          ? new Color(0xffffff)
          : new Color(
              s > 1.22 && h > 1
                ? "#86847b"
                : road
                  ? "#deb673"
                  : winter
                    ? "#ecf6ff"
                    : l.season === "autumn"
                      ? "#caa64e"
                      : h > 11
                        ? "#708c53"
                        : Math.sin(x * 0.13 + Math.sin(z * 0.24)) +
                              Math.cos(z * 0.19) >
                            0.55
                          ? "#a9c965"
                          : "#90b853",
            ).multiplyScalar(0.9 + rand() * 0.15);
      v.push(...a, ...b, ...d);
      if (!pureStudio && Math.min(a[1], b[1], d[1]) < 0.95) {
        // Interpolate across the shoreline, avoiding a jagged strip of
        // triangles switching abruptly between sand and grass.
        for (const point of [a, b, d]) {
          bank
            .copy(col)
            .lerp(sand, Math.min(1, Math.max(0, (0.95 - point[1]) * 1.45)));
          c.push(bank.r, bank.g, bank.b);
        }
      } else for (let k = 0; k < 3; k++) c.push(col.r, col.g, col.b);
    }
    for (let x = i * 26; x < i * 26 + 26; x++)
      for (let z = j * 26; z < j * 26 + 26; z++) {
        const a = pt(x, z),
          b = pt(x, z + 1),
          d = pt(x + 1, z),
          e = pt(x + 1, z + 1);
        face(a, b, d);
        face(b, e, d);
        if (l.blank) {
          // Keep the site and all colliders clear. Only decorative tufts live here.
          if (!data.studio && !winter && rand() < 0.14) {
            const u = x + rand(),
              v = z + rand(),
              h = height(u, v, l);
            if (h > 0.65 && h < 12)
              items.push([2, u, h, v, 0.46 + rand() * 0.62, rand()]);
          }
          continue;
        }
        const X = x + rand(),
          Z = z + rand(),
          h = height(X, Z, l),
          near = Math.hypot(x, z - 22) < 32;
        if (
          h < 0.45 ||
          Math.hypot(x + 18, z + 24) < 4 ||
          Math.hypot(x + 25, z + 19) < 4 ||
          Math.hypot(x + 13, z + 31) < 4 ||
          (Math.abs(X - path(Z)) < 1.8 && Z > -14 && Z < 42) ||
          Math.hypot(X - 19, Z + 39) < 13
        )
          continue;
        const tree =
          rand() < 0.058 + 0.04 * Math.sin(x * 0.29) * Math.sin(z * 0.21) &&
          Math.abs(X - river(Z)) > 6 &&
          (!near || Math.abs(x) > 9) &&
          Math.abs(z + 12) > 2;
        if (tree && !(x < -9 && x > -27 && z > -24 && z < -8))
          items.push([0, X, h, Z, 0.55 + rand() * 1.05, rand()]);
        else if (rand() < 0.016)
          items.push([1, X, h, Z, 0.3 + rand() * 1.3, rand()]);
        else if (near && rand() < 0.85)
          items.push([2, X, h, Z, 0.55 + rand(), rand()]);
      }
    const vertices = new Float32Array(v),
      colors = new Float32Array(c);
    self.postMessage(
      { i, j, key, signature, vertices, colors, items },
      { transfer: [vertices.buffer, colors.buffer] },
    );
  }
};
