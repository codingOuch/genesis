import * as T from "three";
import { random, type Entity } from "./land";
const geo = {
  flag: new T.PlaneGeometry(1, 1, 12, 3).translate(0.5, 0, 0),
  box: new T.BoxGeometry(),
  pine: new T.ConeGeometry(1, 1, 8),
  tip: new T.ConeGeometry(1, 1, 5),
  log: new T.CylinderGeometry(0.81, 1, 1, 8),
  ball: new T.DodecahedronGeometry(1),
  stone: new T.IcosahedronGeometry(1),
};
const mat = new T.MeshStandardMaterial({ flatShading: true, roughness: 1 });
const fabric = new T.MeshStandardMaterial({
  side: T.DoubleSide,
  roughness: 0.92,
});
export const windClock = { value: 0 };
fabric.onBeforeCompile = (shader) => {
  shader.uniforms.uWindTime = windClock;
  shader.vertexShader =
    "uniform float uWindTime;\n" +
    shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
    float sway = 7.0 * position.x - uWindTime * 4.2 + instanceMatrix[3].x;
    transformed.z += position.x * (0.17 * sin(sway) + 0.05 * sin(sway * 1.8 + position.y));
    transformed.y += position.x * (0.09 * sin(sway * 0.7) - 0.08 * position.y);
    transformed.x -= 0.12 * position.x * (1.0 - 2.0 * abs(position.y));`,
    );
};
export class Art {
  parts = new Map<keyof typeof geo, [T.Matrix4, T.Color][]>();
  hit: number[][] = [];
  p(
    k: keyof typeof geo,
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d = w,
    ry = 0,
    rz = 0,
    rx = 0,
  ) {
    if (!this.parts.has(k)) this.parts.set(k, []);
    this.parts
      .get(k)!
      .push([
        new T.Matrix4().compose(
          new T.Vector3(x, y, z),
          new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, "YXZ")),
          new T.Vector3(w, h, d),
        ),
        new T.Color(c),
      ]);
  }
  build(shadow = true) {
    const g = new T.Group();
    this.parts.forEach((arr, k) => {
      const m = new T.InstancedMesh(
        geo[k],
        k === "flag" ? fabric : mat,
        arr.length,
      );
      arr.forEach(([a, c], i) => {
        m.setMatrixAt(i, a);
        m.setColorAt(i, c);
      });
      m.castShadow = shadow && k !== "flag";
      m.receiveShadow = true;
      g.add(m);
    });
    return g;
  }
  tree(x: number, y: number, z: number, s: number, t: number, season: string) {
    const p = this.p.bind(this);
    p("log", "#684030", x, y + s, z, 0.19 * s, 2.5 * s);
    this.hit.push([x, y + 1.3 * s, z, 0.18 * s, 1.6 * s, 0.18 * s]);
    const autumn = season === "autumn",
      snow = season === "winter";
    if (t > 0.77) {
      for (let i = 0; i < 5; i++) {
        const a = i * 2.4;
        p(
          "ball",
          snow
            ? "#dce6ed"
            : autumn || t > 0.96
              ? ["#d96324", "#f49328", "#ffbf35"][i % 3]
              : season === "spring"
                ? "#ffa8b1"
                : ["#70992f", "#92b732", "#accb3e"][i % 3],
          x + Math.cos(a) * s * 0.82,
          y + (2.15 + i * 0.34) * s,
          z + Math.sin(a) * s * 0.8,
          s * 1.18,
          s * 1.16,
          s * 1.25,
          a,
        );
      }
    } else
      for (let i = 0; i < 3; i++)
        p(
          "pine",
          snow && i > 0
            ? "#edf8ff"
            : (t > 0.4
                ? ["#155047", "#1c6952", "#338355"]
                : ["#123e40", "#185449", "#25705a"])[i],
          x,
          y + (1.95 + i * 1.04) * s,
          z,
          (1.4 - i * 0.22) * s,
          2.53 * s,
          (1.4 - i * 0.22) * s,
          t * 9 + i,
        );
  }
  grass(x: number, y: number, z: number, s: number, t: number, flower = false) {
    for (let i = -1; i <= 1; i++)
      this.p(
        "tip",
        t > 0.48 ? "#acc938" : "#668f2f",
        x + i * 0.09,
        y + 0.1 * s,
        z,
        0.05 * s,
        0.39 * s,
        0.05 * s,
        t * 6,
        i * 0.48,
      );
    if (flower || t < 0.23)
      for (let i = 0; i < 3; i++)
        this.p(
          "stone",
          t < 0.08 ? "#fff7cd" : t < 0.16 ? "#ffaf12" : "#9670ed",
          x + 0.18 * Math.cos(i * 2),
          y + (0.29 + i * 0.08) * s,
          z + 0.18 * Math.sin(i * 2),
          0.098 * s,
          0.085 * s,
        );
  }
}
export function asset(e: Entity, season: string) {
  const a = new Art(),
    p = a.p.bind(a),
    k = e.kind,
    rand = random(parseInt(e.id.replace(/\D/g, "")) + 2);
  const box = (
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0,
  ) => p("box", c, x, y, z, w, h, d, 0, r);
  const wall = "#f3d5a0",
    trim = "#a47650",
    wood = "#733e29",
    roof = "#b33520",
    dark = "#312b37",
    gold = "#ffbd36";
  function tower(x: number, y: number, z: number, r: number, h: number) {
    p("log", wall, x, (h - 4) / 2 + y, z, r, h + 4);
    a.hit.push([x, y + h / 2 - 2, z, r * 0.83, h / 2 + 2, r * 0.83]);
    for (const u of [h - 0.85, h - 0.25, h - 4, 1])
      p("log", trim, x, y + u, z, r * 1.04, 0.36);
    p("log", wall, x, y + h - 0.38, z, r * 1.07, 0.84);
    p("log", "#763c31", x, y + h - 0.02, z, r * 1.23, 0.22);
    p("pine", roof, x, y + h + r * 1.24, z, r * 1.32, r * 2.65);
    p("pine", "#d54a22", x, y + h + r * 1.9, z, r * 0.72, r * 1.48);
    p("ball", gold, x, y + h + r * 2.62, z, 0.18, 0.21);
    box(wood, x, y + h + r * 2.62 + 1, z, 0.065, 2, 0.065);
    p("flag", "#e52c1d", x, y + h + r * 2.62 + 1.5, z, 1.65, 0.82, 1);
    p("ball", gold, x, y + h + r * 2.62 + 2.03, z, 0.09, 0.12);
    box("#a52420", x, y + h - 4.8, z + r * 0.89, r * 0.53, 2.6, 0.09);
    box(gold, x, y + h - 4.8, z + r * 0.89 + 0.06, 0.41, 0.41, 0.08, 0.78);
    for (let i = 0; i < 8; i++) {
      let t = (i * Math.PI) / 4 + 0.39;
      p(
        "box",
        dark,
        x + Math.sin(t) * r * 0.825,
        y + h - 2.18,
        z + Math.cos(t) * r * 0.825,
        0.4,
        1.2,
        0.12,
        t,
      );
    }
  }
  switch (k) {
    case "castle":
      tower(1, 0, -2, 2.85, 15);
      tower(-2, 0, -0.6, 2.1, 11);
      tower(3.6, 0, 1, 1.7, 10);
      for (const x of [-6, 6])
        for (const z of [-5, 5]) tower(x, 0, z, 1.75, 7 + rand() * 3);
      for (const s of [-1, 1]) {
        box(wall, 6 * s, 0, 0, 1, 10, 10);
        for (const y of [0.44, 4.58]) {
          box(trim, 6 * s, y, 0, 1.18, 0.23, 10);
          box(trim, 3.7 * s, y, 5, 4.6, 0.23, 1.16);
        }
        for (const z of [-2.1, 0, 2.1]) {
          box(dark, 6.52 * s, 2.91, z, 0.07, 1.35, 0.32);
          box(trim, 6.56 * s, 2.19, z, 0.14, 0.15, 0.6);
        }
        // Open gate leaves tuck inside the entrance. The arch sits above
        // the walkable gap rather than covering it with a door texture.
        box(wood, 1.18 * s, 1.32, 4.86, 0.14, 2.64, 1.33);
        for (const y of [0.49, 2.02])
          box(dark, 1.1 * s, y, 4.86, 0.07, 0.15, 1.37);
        for (let n = 0; n < 5; n++)
          box(
            n % 2 ? "#e1af77" : trim,
            s * 1.34,
            0.24 + n * 0.49,
            5.57,
            0.37,
            0.47,
            0.33,
          );
        a.hit.push([6 * s, 0, 0, 0.5, 5, 5]);
        box(wall, 3.6 * s, 0, 5, 4.8, 10, 1);
        a.hit.push([3.6 * s, 0, 5, 2.4, 5, 0.5]);
        for (let i = -4; i < 5; i += 1.4)
          box(wall, 6 * s, 5.4, i, 1, 0.9, 0.76);
      }
      box(wall, 0, 0, -5, 12, 10, 1);
      a.hit.push([0, 0, -5, 6, 5, 0.5]);
      for (const x of [-3.3, 3.3]) {
        box(trim, x, 1.2, 5.48, 0.55, 7.6, 0.44);
        box(wall, x, 4.85, 5.48, 0.79, 0.46, 0.65);
        box(roof, x, 2.5, 5.8, 0.7, 2.3, 0.09);
        box(gold, x, 2.4, 5.89, 0.33, 0.33, 0.07, 0.785);
      }
      for (let i = 0; i < 11; i++) {
        const angle = (Math.PI * (i + 0.5)) / 11;
        box(
          i === 5 ? gold : i % 2 ? "#e1af77" : trim,
          1.34 * Math.cos(angle),
          2.44 + 1.34 * Math.sin(angle),
          5.59,
          i === 5 ? 0.62 : 0.4,
          0.4,
          0.35,
          angle,
        );
      }
      box(trim, 0, 4.35, 5.5, 3.5, 0.18, 0.3);
      box(wall, 0, 4.6, 5, 3, 2, 1);
      a.hit.push([0, 4.6, 5, 1.5, 1, 0.5]);
      for (let i = -5; i <= 5; i += 1.25) box(wall, i, 5.35, 5, 0.7, 0.85, 1);
      break;
    case "house":
      box(wall, 0, 0.55, 0, 5, 5, 4);
      a.hit.push([0, 0.55, 0, 2.5, 2.5, 2]);
      for (const s of [-1, 1]) {
        box(roof, s * 1.35, 4.04, 0, 3.61, 0.32, 5, -s * 0.72);
        box(wood, s * 2.36, 1.5, 2, 0.22, 3.2, 0.25);
        box(wood, s * 1.5, 1.7, 2, 0.95, 1.28, 0.13);
        box(gold, s * 1.5, 1.7, 2.1, 0.71, 0.89, 0.1);
        box(wood, s * 1.5, 1.7, 2.2, 0.07, 1, 0.07);
      }
      for (let i = 0; i < 10; i++)
        box(trim, 0, 3 + i * 0.21, 0, 5 - i * 0.5, 0.23, 4);
      box(dark, 0, 4, 2.02, 0.82, 0.82, 0.13);
      box(gold, 0, 4, 2.1, 0.53, 0.53, 0.1);
      box(wood, 0, 1, 2, 1.27, 2.36, 0.25);
      box(trim, 1.6, 4.7, -1, 0.72, 2.1, 0.75);
      break;
    case "road":
    case "bridge":
      for (let i = -16; i <= 16; i++) {
        let y = k === "road" ? 0 : 1.4 - 0.004 * i * i;
        box(k === "road" ? trim : "#ae6840", i * 0.5, y, 0, 0.49, 0.24, 3.4);
        a.hit.push([i * 0.5, y, 0, 0.25, 0.12, 1.7]);
        if (k === "bridge")
          for (const s of [-1, 1]) {
            if (i % 4 === 0)
              box(wood, i * 0.5, y - 1, s * 1.58, 0.23, 4.3, 0.23);
            box(wood, i * 0.5, y + 0.95, s * 1.58, 0.55, 0.14, 0.16);
          }
      }
      break;
    case "wall":
      box(wall, 0, 1, 0, 10, 6, 1);
      a.hit.push([0, 1, 0, 5, 3, 0.5]);
      for (let i = -4; i <= 4; i += 2) box(wall, i, 4.4, 0, 1, 0.95, 1);
      break;
    case "cave":
      for (let i = -1; i <= 1; i++) {
        const h = i ? 1 : 4;
        p("ball", "#716961", i * 3, h, 0, i ? 2 : 4, 2, 6);
        a.hit.push([i * 3, h, 0, i ? 1.25 : 3, i ? 2 : 1.15, 4]);
      }
      break;
    case "forest":
      for (let i = 0; i < e.count!; i++) {
        let r = (Math.sqrt(rand()) * e.radius!) / e.scale,
          t = rand() * 6.28;
        a.tree(
          Math.cos(t) * r,
          0,
          Math.sin(t) * r,
          0.65 + rand(),
          rand(),
          season,
        );
      }
      break;
    case "tree":
      a.tree(0, 0, 0, 1, 0.6, season);
      break;
    case "grass":
    case "flower":
      a.grass(0, 0, 0, 1, 0.15, k === "flower");
      break;
    case "rock":
      p("ball", "#77736c", 0, 0.32, 0, 1, 1);
      a.hit.push([0, 0.4, 0, 0.7, 0.7, 0.7]);
      break;
    case "dragon":
    case "deer": {
      const c = k === "dragon" ? "#693894" : "#bb6632";
      for (const s of [-1, 1]) {
        for (const z of [-0.38, 0.38])
          box(wood, 0.18 * s, 0.4, z, 0.11, 0.8, 0.12);
        if (k === "dragon")
          box("#903268", 1 * s, 1.4, 0, 2.1, 0.1, 1, 0.48 * s);
        else box(trim, s * 0.16, 1.84, 0.65, 0.065, 0.52, 0.06, -0.44 * s);
      }
      p("ball", c, 0, 0.92, 0, 0.38, 0.41, 0.77);
      box(c, 0, 1.26, 0.54, 0.31, 0.68, 0.32);
      box(c, 0, 1.52, 0.72, 0.39, 0.31, 0.58);
      box(dark, 0, 1.5, 1, 0.27, 0.19, 0.12);
      break;
    }
    default: {
      const knight = k === "knight",
        c = knight ? "#96aabd" : "#6b994b";
      for (const s of [-1, 1]) {
        box(dark, s * 0.14, 0.34, 0, 0.21, 0.68, 0.26);
        box(c, s * 0.36, 1, 0, 0.2, 0.68, 0.28);
      }
      box(c, 0, 1, 0, 0.54, 0.77, 0.38);
      box(wood, 0, 0.75, 0, 0.57, 0.13, 0.42);
      box(knight ? "#d0dbe1" : "#efac77", 0, 1.59, 0, 0.45, 0.47, 0.42);
      box(dark, 0, 1.6, 0.216, 0.41, 0.09, 0.035);
      box(knight ? roof : wood, 0, 1.87, 0, 0.19, 0.21, 0.45);
      box(roof, 0, 1, -0.23, 0.61, 0.95, 0.09);
    }
  }
  return a;
}
