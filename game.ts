import * as T from "three";
import type { RigidBody } from "@dimforge/rapier3d-compat";
import { Art, asset, windClock } from "./art";
import { height, isStudio, type Entity } from "./land";
import {
  poses,
  ui,
  state,
  patch,
  player as p,
  say,
  tick,
  undo,
  run,
  footprint,
} from "./world";
import { atmosphere } from "./sky";
import {
  advance,
  bindStage,
  closeDirector,
  display,
  film,
  updateFilm,
} from "./director";
export const keys = new Set<string>();
export function view() {
  patch({ god: !state().god });
  document.exitPointerLock?.();
  keys.clear();
}
export async function start(canvas: HTMLCanvasElement) {
  const loadPhysics = import("@dimforge/rapier3d-compat");
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(65, 1, 0.06, 520);
  const sky = atmosphere(scene);
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(innerWidth, innerHeight, false);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  }
  resize();
  window.addEventListener("resize", resize);
  const { default: R } = await loadPhysics;
  await R.init();
  const physics = new R.World({ x: 0, y: -18, z: 0 }),
    control = physics.createCharacterController(0.025);
  control.enableAutostep(0.48, 0.16, false);
  control.enableSnapToGround(0.28);
  control.setMaxSlopeClimbAngle(1.04);
  const body = physics.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y, p.z),
  );
  const capsule = physics.createCollider(
    R.ColliderDesc.capsule(0.55, 0.31),
    body,
  );
  const tiles = new Map<
    string,
    { signature: string; body: RigidBody; group: T.Group }
  >();
  let worker: Worker,
    building = false;
  const terrainMat = new T.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
  });
  function dispose(g: T.Object3D) {
    g.removeFromParent();
    g.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
      else if (o instanceof T.Mesh) o.geometry.dispose();
    });
  }
  function solids(hits: number[][], x = 0, y = 0, z = 0, s = 1, yaw = 0) {
    const b = physics.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(x, y, z)
        .setRotation(
          new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw),
        ),
    );
    for (const [u, v, w, a, h, d] of hits)
      physics.createCollider(
        R.ColliderDesc.cuboid(a * s, h * s, d * s).setTranslation(
          u * s,
          v * s,
          w * s,
        ),
        b,
      );
    return b;
  }
  function terrain() {
    worker?.terminate();

    building = true;
    patch({ ready: false });
    const w = state().world;
    const tasks = [];
    for (let i = -4; i < 4; i++)
      for (let j = -4; j < 4; j++) {
        const key = i + "," + j;
        const edits = w.edits.filter(
          (e) =>
            Math.hypot(e.x - i * 26 - 13, e.z - j * 26 - 13) <= 19 + e.r * 1.5,
        );
        const signature = JSON.stringify([
          w.seed,
          w.season,
          w.blank,
          isStudio(w),
          edits,
        ]);
        if (tiles.get(key)?.signature !== signature)
          tasks.push({ key, signature, i, j, edits });
      }
    let pending = tasks.length;
    if (!pending) {
      building = false;
      patch({ ready: true });
      return;
    }
    worker = new Worker(new URL("./terrain.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({
      data: { vertices, colors, items, i, j, key, signature },
    }) => {
      const old = tiles.get(key);
      if (old) {
        dispose(old.group);
        physics.removeRigidBody(old.body);
      }
      const chunks = new T.Group();
      scene.add(chunks);
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(vertices, 3));
      geo.setAttribute("color", new T.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, terrainMat);
      mesh.receiveShadow = true;
      chunks.add(mesh);
      const art = new Art(),
        grass = new Art();
      for (const [kind, x, y, z, s, t] of items) {
        if (kind === 0) art.tree(x, y - 0.16, z, s, t, w.season);
        else if (kind === 1)
          art.p("stone", "#898779", x, y, z, s, s * 0.72, s * 0.86, t * 6);
        else grass.grass(x, y, z, s, t);
      }
      const group = art.build();
      chunks.add(group);
      if (grass.parts.size) {
        const lod = new T.LOD();
        lod.position.set(i * 26 + 13, 0, j * 26 + 13);
        const near = grass.build(false);
        near.position.copy(lod.position).negate();
        lod.addLevel(near, 0);
        lod.addLevel(new T.Group(), 49);
        chunks.add(lod);
      }
      const b = solids(art.hit);
      tiles.set(key, { signature, body: b, group: chunks });
      physics.createCollider(
        R.ColliderDesc.trimesh(
          vertices,
          Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i),
          R.TriMeshFlags.FIX_INTERNAL_EDGES,
        ),
        b,
      );
      if (--pending === 0) {
        building = false;
        worker.terminate();
        physics.step();
        patch({ ready: true });
        teleport();
      }
    };
    worker.postMessage({
      seed: w.seed,
      tasks,
      season: w.season,
      blank: !!w.blank,
      studio: isStudio(w),
    });
  }
  let vy = 0,
    grounded = false;
  function teleport() {
    p.y = Math.max(p.y, height(p.x, p.z, state().world) + 1);
    body.setTranslation(p, true);
    vy = 0;
  }
  type ObjectState = {
    e: Entity;
    g: T.Group;
    b?: RigidBody;
    age: number;
    npc: boolean;
  };
  const live = new Map<string, ObjectState>();
  const orbit = {
    x: p.x,
    z: p.z,
    y: 1,
    turn: 0,
    pitch: -1.02,
    range: 36,
    zoom: 1,
  };
  let pitchTarget: number | undefined;
  function frame(fresh = true) {
    const { world: w, god } = state(),
      focus = w.entities.find((e) => e.id === w.focus);
    const river = w.edits.find((a) => a.anchor && a.anchor === w.focus);
    const e = focus && !live.get(focus.id)?.npc ? focus : undefined;
    const size = e?.scale ?? 1;
    const top = e
      ? size *
          (
            {
              castle: 24.5,
              house: 6,
              tree: 5,
              forest: 6,
              wall: 6,
              cave: 6,
            } as Record<string, number>
          )[e.kind] || 1
      : 0;
    const r = river ? river.r + 5 : e ? footprint(e) : 8;
    const x = e?.x ?? p.x,
      z = e?.z ?? p.z;
    const floor = height(x, z, w);
    if (god) {
      if (fresh) {
        orbit.turn = e?.kind === "castle" ? 0.45 : 0;
        orbit.pitch = e?.kind === "castle" ? -0.85 : -1.06;
        orbit.zoom = 1;
      }
      orbit.x = x;
      orbit.z = z;
      orbit.y = e ? floor + top * 0.29 : p.y;
      const range = Math.max(
        26,
        (r * 2.45) / Math.min(cam.aspect, 1),
        top * 2.05,
      );
      orbit.range = range;
    } else if (e?.kind === "castle") {
      const distance = Math.hypot(x - p.x, z - p.z);
      const ahead =
        ((p.x - x) * Math.sin(p.yaw) + (p.z - z) * Math.cos(p.yaw)) / distance;
      if (ahead > 0.85 && distance > footprint(e)) {
        const rel = floor - p.y - 0.71;
        pitchTarget = Math.max(
          -1.25,
          Math.min(
            1.25,
            (Math.atan2(rel + top, distance) +
              Math.atan2(rel, distance - footprint(e))) *
              0.5 -
              0.07,
          ),
        );
      }
    }
  }
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!state().god) return;
      e.preventDefault();
      orbit.zoom = T.MathUtils.clamp(
        orbit.zoom * Math.exp(e.deltaY * 0.0012),
        0.24,
        2,
      );
    },
    { passive: false },
  );
  function sync(force = false) {
    const w = state().world;
    for (const [id, o] of live)
      if (force || !w.entities.includes(o.e)) {
        dispose(o.g);
        if (o.b) physics.removeRigidBody(o.b);
        const next = w.entities.find((e) => e.id === id);
        if (!next || next.x !== o.e.x || next.z !== o.e.z) poses.delete(id);
        live.delete(id);
      }
    for (const e of w.entities)
      if (!live.has(e.id)) {
        const { scale: s, kind } = e,
          { x, z, yaw } = poses.get(e.id) ?? e,
          y = kind === "bridge" ? 0 : height(x, z, w);
        const art = asset(e, w.season);
        if (kind === "road") {
          const offset = (u: number) =>
            (height(x + u * s * Math.cos(yaw), z - u * s * Math.sin(yaw), w) -
              y) /
            s;
          art.parts.forEach((arr) =>
            arr.forEach(([m]) => {
              m.elements[13] += offset(m.elements[12]);
            }),
          );
          art.hit.forEach((a) => (a[1] += offset(a[0])));
        }
        if (kind === "forest") {
          const offset = (u: number, v: number) =>
            (height(x + u * s, z + v * s, w) - y) / s;
          art.parts.forEach((arr) =>
            arr.forEach(([m]) => {
              const a = m.elements;
              a[13] += offset(a[12], a[14]);
            }),
          );
          art.hit.forEach((a) => (a[1] += offset(a[0], a[2])));
        }
        const g = art.build();
        g.rotation.y = yaw;
        g.position.set(x, y, z);
        g.scale.setScalar(s);
        scene.add(g);
        live.set(e.id, {
          e,
          g,
          b: art.hit.length ? solids(art.hit, x, y, z, s, yaw) : undefined,
          age: force ? 1 : 0,
          npc: ["deer", "knight", "dragon", "villager"].includes(kind),
        });
      }
  }
  terrain();
  sync(true);
  ui.subscribe((a, b) => {
    const changed =
      a.world.blank !== b.world.blank ||
      a.world.edits !== b.world.edits ||
      a.world.season !== b.world.season;
    if (changed || isStudio(a.world) !== isStudio(b.world)) terrain();
    if (
      changed ||
      a.world.entities !== b.world.entities ||
      a.revision !== b.revision
    )
      sync(changed || a.revision !== b.revision);
    if (a.revision !== b.revision) teleport();
    if (a.god !== b.god) {
      pitchTarget = undefined;
      if (a.god) frame();
    } else if (
      a.world.entities !== b.world.entities ||
      a.world.focus !== b.world.focus ||
      a.world.edits !== b.world.edits
    )
      frame(a.world.focus !== b.world.focus);
  });
  const input = document.querySelector("input")!;
  const typing = () =>
    document.activeElement?.matches("input,textarea,select") ?? false;
  film.subscribe((s, b) => {
    if (s.open !== b.open || s.viewing !== b.viewing) keys.clear();
  });
  function interact() {
    for (const { e, g, npc } of live.values())
      if (npc && Math.hypot(p.x - g.position.x, p.z - g.position.z) < 4) {
        const mode = e.mode === "follow" ? "idle" : "follow";
        run([{ name: "createBehavior", args: { id: e.id, mode } }]);
        say(e.id + (mode === "idle" ? " 停下了脚步" : " 正在跟随你"));
        return;
      }
    say("靠近生物后按 E 互动");
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (film.getState().open) {
        closeDirector();
        return;
      }
      input.blur();
      patch({ config: false });
      keys.clear();
      return;
    }
    if (typing() || state().config) return;
    if (e.code === "Enter" || e.code === "Slash") {
      if (film.getState().open) return;
      e.preventDefault();
      document.exitPointerLock();
      input.focus();
      return;
    }
    if (e.code === "Space" || e.code === "KeyF" || e.code === "KeyV")
      e.preventDefault();
    if (e.repeat) return;
    if (e.ctrlKey && e.code === "KeyZ") {
      e.preventDefault();
      undo(e.shiftKey);
      return;
    }
    if (e.code === "KeyV") view();
    if (
      film.getState().open &&
      ["KeyW", "KeyA", "KeyS", "KeyD", "KeyV", "KeyQ", "Space"].includes(e.code)
    )
      updateFilm({ playing: false, viewing: false });
    if (e.code === "KeyF") {
      run([{ name: "setPlayerAbility", args: { fly: !state().world.fly } }]);
      say(state().world.fly ? "飞行开启 · 空格上升 / Q 下降" : "飞行已关闭");
    }
    if (e.code === "KeyE") interact();
    keys.add(e.code);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());
  canvas.onclick = () => {
    input.blur();
    if (film.getState().open) {
      updateFilm({ playing: false, viewing: false });
      return;
    }
    canvas.requestPointerLock()?.catch(() => say("拖动鼠标调整视角"));
  };
  window.addEventListener("mousemove", (e) => {
    if (
      document.pointerLockElement === canvas ||
      (e.buttons === 1 && e.target === canvas)
    ) {
      if (film.getState().viewing)
        updateFilm({ viewing: false, playing: false });
      p.yaw -= e.movementX * 0.0024;
      pitchTarget = undefined;
      if (state().god)
        orbit.pitch = T.MathUtils.clamp(
          orbit.pitch - e.movementY * 0.0024,
          -1.54,
          -0.1,
        );
      else
        p.pitch = T.MathUtils.clamp(
          p.pitch - e.movementY * 0.0024,
          -1.48,
          1.48,
        );
    }
  });
  document.addEventListener("pointerlockchange", () => keys.clear());
  let last = performance.now(),
    t = 0,
    frames = 0,
    prev = 0;
  let delta = 0;
  bindStage(renderer, scene, (camera, at) => {
    const w = state().world;
    windClock.value = at ?? t;
    sky(
      camera,
      w.time,
      w.weather,
      at ?? t,
      at === undefined ? delta : 0,
      isStudio(w),
      w.season,
    );
  });
  function loop(now: number) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (building) return;
    t += dt;
    delta = dt;
    advance(dt);
    tick(dt, t);
    const { world: w, god, config } = state();
    const down = (k: string) => Number(!config && !typing() && keys.has(k));
    const fly = w.fly || god,
      speed = w.speed * (down("ShiftLeft") ? 2 : 1) * (fly ? 2 : 1);
    const move = new T.Vector3(
      down("KeyD") - down("KeyA"),
      0,
      down("KeyS") - down("KeyW"),
    )
      .normalize()
      .applyAxisAngle(new T.Vector3(0, 1, 0), p.yaw)
      .multiplyScalar(speed * dt);
    if (fly) vy = (down("Space") - down("KeyQ")) * speed;
    else if (p.y < 0.65 && height(p.x, p.z, w) < 0)
      vy = down("Space") ? 5 : (0.67 - p.y) * 6;
    else if (grounded && down("Space")) vy = 7.6;
    else vy = Math.max(-40, vy - w.gravity * dt);
    move.y = vy * dt;
    control.computeColliderMovement(capsule, move);
    const d = control.computedMovement();
    grounded = control.computedGrounded();
    if ((grounded && vy < 0) || (vy > 0 && d.y < move.y - 0.001)) vy = 0;
    p.x = T.MathUtils.clamp(p.x + d.x, -101, 101);
    p.z = T.MathUtils.clamp(p.z + d.z, -101, 101);
    p.y = Math.min(88, p.y + d.y);
    if (p.y < height(p.x, p.z, w) - 2) p.y = height(p.x, p.z, w) + 1;
    body.setNextKinematicTranslation(p);
    physics.step();
    if (pitchTarget !== undefined) {
      p.pitch = T.MathUtils.damp(p.pitch, pitchTarget, 8, dt);
      if (Math.abs(p.pitch - pitchTarget) < 0.001) pitchTarget = undefined;
    }
    cam.position.set(p.x, p.y + 0.71, p.z);
    cam.rotation.set(p.pitch, p.yaw, 0, "YXZ");
    if (god) {
      if (move.x || move.z || move.y) {
        orbit.x = T.MathUtils.clamp(orbit.x + d.x, -101, 101);
        orbit.z = T.MathUtils.clamp(orbit.z + d.z, -101, 101);
        orbit.y = T.MathUtils.clamp(orbit.y + d.y, 0, 95);
      }
      cam.position.set(orbit.x, orbit.y, orbit.z);
      cam.rotation.set(orbit.pitch, p.yaw + orbit.turn, 0, "YXZ");
      cam.translateZ(Math.min(360, orbit.range * orbit.zoom));
    }
    for (const obj of live.values()) {
      const { e, g, npc } = obj;
      if (obj.age < 1) {
        obj.age += dt * 1.8;
        g.scale.setScalar(
          e.scale * (1 - Math.pow(1 - Math.min(1, obj.age), 3)),
        );
      }
      if (!npc) continue;
      poses.set(e.id, { x: g.position.x, z: g.position.z, yaw: g.rotation.y });
      if (e.mode === "idle") continue;
      const v = g.position,
        phase = t * 0.36 + e.x * 7,
        follow = e.mode === "follow";
      const dx = (follow ? p.x : e.x + 4 * Math.sin(phase)) - v.x,
        dz =
          (follow
            ? p.z
            : e.z + (e.mode === "patrol" ? 0 : 4 * Math.cos(phase * 0.67))) -
          v.z;
      const dist = Math.hypot(dx, dz);
      if (dist > (follow ? 2 : 0.1)) {
        const step = Math.min(1, (dt * (follow ? 4 : 1.35)) / dist);
        v.x += dx * step;
        v.z += dz * step;
        g.rotation.y = Math.atan2(dx, dz);
      }
      v.y =
        Math.max(-0.35, height(v.x, v.z, w)) +
        (e.kind === "dragon"
          ? 3 + 0.5 * Math.sin(phase)
          : 0.055 * Math.abs(Math.sin(phase * 16)));
    }
    display(cam);
    frames++;
    if (now - prev > 500) {
      document.getElementById("coords")!.textContent = [p.x, p.y, p.z]
        .map((n, i) => "XYZ"[i] + " " + Math.round(n))
        .join("   ");
      canvas.dataset.fps = String(Math.round((frames * 1000) / (now - prev)));
      prev = now;
      frames = 0;
    }
  }
  requestAnimationFrame(loop);
}
