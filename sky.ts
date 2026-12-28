import * as T from "three";
import { random } from "./land";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Art } from "./art";

// The foothills start outside the editable square. This gives the horizon
// depth without putting procedural trees or collisions in the player's set.
function foothills() {
  const group = new T.Group(),
    trees = new Art(),
    rand = random(183);
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const sides = 192;
  for (let row = 0; row <= 12; row++) {
    for (let i = 0; i < sides; i++) {
      const angle = (i * 2 * Math.PI) / sides;
      const u = Math.cos(angle),
        v = Math.sin(angle);
      const depth = row * 6.8;
      const r = 104 / Math.max(Math.abs(u), Math.abs(v)) + depth;
      const x = r * u,
        z = r * v;
      const y =
        1 +
        Math.min(depth / 22, 1) *
          (6 +
            row * 0.7 +
            3.4 * Math.sin(x * 0.09 + z * 0.05) +
            2.3 * Math.sin(z * 0.16 - x * 0.02) +
            rand() * 1.7);
      vertices.push(x, y, z);
      const shade = new T.Color(0xffffff).multiplyScalar(
        0.96 - row * 0.05 + rand() * 0.07,
      );
      colors.push(shade.r, shade.g, shade.b);
      if (row < 12) {
        const a = row * sides + i,
          b = row * sides + ((i + 1) % sides);
        indices.push(a, b, a + sides, b, b + sides, a + sides);
      }
      if (
        row > 0 &&
        row < 7 &&
        rand() < 0.58 + 0.25 * Math.sin(angle * 15 + row * 0.4)
      ) {
        const scale = 0.65 + rand() * 1.55;
        trees.tree(x, y - 0.5, z, scale, rand() * 0.76, "summer");
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
  });
  group.add(new T.Mesh(geo, mat), trees.build(false));
  return { group, mat };
}
export function atmosphere(scene: T.Scene) {
  const peaks: T.BufferGeometry[] = [];
  const rand = random(888),
    a = new Art(),
    clouds = new Art();
  for (let i = 0; i < 90; i++) {
    let t = i * 2.4,
      r =
        104 / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))) +
        58 +
        rand() * 57,
      x = Math.cos(t) * r,
      z = Math.sin(t) * r,
      h = 40 + rand() * 50;
    const peak = new T.ConeGeometry(1, 1, 10, 5, true).toNonIndexed();
    const pos = peak.attributes.position,
      colors = [];
    for (let n = 0; n < pos.count; n++) {
      const u = pos.getX(n),
        v = pos.getY(n) + 0.5,
        w = pos.getZ(n);
      const f = 1 + 0.21 * Math.sin(u * 17 + w * 5 + t);
      pos.setXYZ(
        n,
        x + u * 47 * f + v * 12 * Math.sin(t),
        v * h - 11 + Math.sin(u * 16 + w * 8) * 5,
        z + w * 44 * f,
      );
      const color = new T.Color(
        pos.getY(n) > h * 0.66 - 10 ? "#ffffff" : "#547697",
      );
      colors.push(color.r, color.g, color.b);
    }
    peak.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    peak.computeVertexNormals();
    peaks.push(peak);
    for (let j = 0; j < 4; j++)
      a.p(
        "tip",
        "#47658b",
        x + rand() * 36 - 18,
        h * 0.27 - 9,
        z + rand() * 20 - 10,
        21,
        h * 0.57,
        20,
        t + j,
      );
  }
  for (let i = 0; i < 28; i++) {
    const t = rand() * 6.28,
      x = Math.cos(t) * 130,
      z = Math.sin(t) * 130,
      y = 24 + rand() * 52;
    for (let j = -4; j <= 4; j++)
      clouds.p(
        "ball",
        "#fffbef",
        x + j * 4,
        y + rand() * 2,
        z + rand() * 4,
        7,
        (6 - Math.abs(j)) * (0.4 + rand()),
        6,
      );
  }
  const landscape = new T.Group();
  let hills: ReturnType<typeof foothills> | undefined;
  const sight = new T.Vector3();
  landscape.add(
    new T.Mesh(
      mergeGeometries(peaks),
      new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }),
    ),
  );
  const cg = clouds.build(false);
  landscape.add(a.build(false), cg);
  scene.add(landscape);
  const sun = new T.DirectionalLight(0xffedc4, 2),
    ambient = new T.HemisphereLight(0xfffaff, 0xb0b5ab, 1.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -43,
    right: 43,
    top: 43,
    bottom: -43,
    near: 1,
    far: 200,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0002;
  scene.add(sun, sun.target, ambient);
  const fog = (scene.fog = new T.FogExp2(0xffefdb, 0.007));
  const uniforms = {
    sun: { value: new T.Vector3() },
    light: { value: 1 },
    horizon: { value: fog.color },
  };
  const sky = new T.Mesh(
    new T.SphereGeometry(410, 40, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader:
        "varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 dir;uniform vec3 sun,horizon;uniform float light;
void main(){vec3 d=normalize(dir);float s=max(0.,dot(d,sun));vec3 c=mix(horizon,mix(vec3(.006,.014,.058),vec3(.036,.39,.88),light),smoothstep(-.08,.46,d.y));c+=vec3(1.,.65,.26)*(pow(s,12.)*.42+pow(s,180.)*.85+smoothstep(.99915,.99935,s)*3.);
gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
}`,
    }),
  );
  landscape.add(sky);
  const backdrop = new T.Color();
  const night = new T.Color(0x273453);
  const whiteSun = new T.Color(0xfff9ee);
  const whiteAmbient = new T.Color(0xf2f6ff);
  const floor = new T.Shape();
  floor.moveTo(-600, -600);
  floor.lineTo(-600, 600);
  floor.lineTo(600, 600);
  floor.lineTo(600, -600);
  floor.closePath();
  const hole = new T.Path();
  hole.moveTo(-104, -104);
  hole.lineTo(104, -104);
  hole.lineTo(104, 104);
  hole.lineTo(-104, 104);
  hole.closePath();
  floor.holes.push(hole);
  const outer = new T.Mesh(
    new T.ShapeGeometry(floor),
    new T.MeshStandardMaterial({ color: 0xffffff }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = 1;
  scene.add(outer);
  const water = new T.Mesh(
    new T.PlaneGeometry(600, 600),
    new T.MeshStandardMaterial({ color: 0x20c2cd, roughness: 0.54 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.receiveShadow = true;
  scene.add(water);
  const ripple = new Art();
  for (let i = 0; i < 4500; i++)
    ripple.p(
      "box",
      rand() > 0.6 ? "#a2eee4" : "#50cdd0",
      rand() * 150 - 75,
      0.018,
      rand() * 150 - 75,
      0.2 + rand() * 1.6,
      0.012,
      0.025 + rand() * 0.06,
    );
  const waves = ripple.build(false);
  scene.add(waves);
  const drops = new T.BufferGeometry(),
    points = Float32Array.from({ length: 6000 }, () => rand() * 40 - 20);
  drops.setAttribute("position", new T.BufferAttribute(points, 3));
  const rain = new T.Points(
    drops,
    new T.PointsMaterial({
      size: 0.085,
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
    }),
  );
  scene.add(rain);
  return (
    camera: T.Camera,
    h: number,
    weather: string,
    t: number,
    dt: number,
    blank: boolean,
    season: string,
  ) => {
    const angle = ((h - 6) / 12) * Math.PI,
      day = T.MathUtils.smoothstep(Math.sin(angle), -0.18, 0.54),
      wet = weather !== "clear";
    landscape.visible = !blank;
    outer.visible = blank;
    if (!blank) {
      if (!hills) {
        hills = foothills();
        landscape.add(hills.group);
      }
      hills.mat.color.set(
        season === "winter"
          ? 0xecf6ff
          : season === "autumn"
            ? 0xcaa64e
            : 0x90b853,
      );
    }
    const dir = uniforms.sun.value
      .set(
        (blank ? -1.18 : -0.86) * Math.cos(angle),
        Math.sin(angle) * (blank ? 1.1 : 0.77),
        blank ? 0.62 : 0.66,
      )
      .normalize();
    sky.position.copy(camera.position);
    uniforms.light.value = day * (wet ? 0.42 : 1);
    fog.color
      .set(wet ? 0xc1d1dd : day < 0.86 ? 0xffb487 : 0xe1f0ff)
      .lerp(night, 1 - day);
    fog.density = weather === "fog" ? 0.035 : wet ? 0.015 : 0.0056;
    ambient.intensity = 0.43 + day * 1.19;
    sun.intensity = day * (wet ? 0.65 : 2.94);
    if (blank) {
      ambient.color.copy(whiteAmbient);
      sun.color.copy(whiteSun);
      fog.color
        .set(wet ? 0xdae0e6 : day < 0.86 ? 0xffdfc9 : 0xfafbfd)
        .lerp(night, 1 - day);
      fog.density = weather === "fog" ? 0.035 : wet ? 0.015 : 0.006;
      scene.background = backdrop.copy(fog.color);
      sun.intensity = day * (wet ? 0.7 : 1.82);
      ambient.intensity = 0.48 + day * 1.38;
    } else {
      scene.background = null;
      ambient.color.set(0xfffaff);
      sun.color.set(0xffedc4);
    }
    // In crane/overhead shots the camera may be far outside the subject's
    // shadow frustum. Keep the light centred near the visible ground instead.
    camera.getWorldDirection(sight);
    const aim = T.MathUtils.clamp(
      (camera.position.y - 1) / Math.max(0.1, -sight.y),
      18,
      180,
    );
    sun.target.position.copy(camera.position).addScaledVector(sight, aim);
    sun.position.copy(sun.target.position).addScaledVector(dir, 86);
    cg.rotation.y = t * 0.002;
    waves.position.x = Math.sin(t * 0.8) * 0.6;
    rain.visible = wet && weather !== "fog";
    if (rain.visible) {
      rain.position.copy(camera.position);
      rain.material.size = weather === "snow" ? 0.104 : 0.046;
      for (let i = 1; i < points.length; i += 3) {
        points[i] -= dt * (weather === "snow" ? 2 : 17);
        if (points[i] < -20) points[i] += 40;
      }
      drops.attributes.position.needsUpdate = true;
    }
  };
}
