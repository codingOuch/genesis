import * as T from "three";
import { create } from "zustand";
import { poseAt, ratios, readFrame, type Ratio, type Shot } from "./cinema";
import { state, ui } from "./world";

export const film = create(() => ({
  open: false,
  selected: "",
  viewing: false,
  playing: false,
  cursor: 0,
  ratio: "16:9" as Ratio,
  lens: 55,
}));
export const updateFilm = film.setState;
export function activeShot() {
  const choices = state().world.shots;
  return (
    choices?.find((s) => s.id === film.getState().selected) ?? choices?.at(-1)
  );
}
export function showDirector(shot = activeShot()) {
  document.exitPointerLock?.();
  updateFilm({
    open: true,
    selected: shot?.id ?? "",
    viewing: !!shot,
    playing: false,
    cursor: 0,
    ratio: shot?.ratio ?? "16:9",
  });
}
export function closeDirector() {
  document.exitPointerLock?.();
  updateFilm({ open: false, playing: false, viewing: false });
}
export const scrub = (cursor: number) =>
  updateFilm({ viewing: true, playing: false, cursor });
export function advance(dt: number) {
  const st = film.getState();
  if (!st.open || !st.playing) return;
  const shot = activeShot();
  if (!shot) {
    updateFilm({ playing: false, viewing: false });
    return;
  }
  const next = st.cursor + dt / shot.seconds;
  updateFilm({ cursor: Math.min(1, next), playing: next < 1, viewing: true });
}
ui.subscribe((s, prev) => {
  if (s.revision !== prev.revision) {
    closeDirector();
    updateFilm({ selected: "", cursor: 0 });
    return;
  }
  const list = s.world.shots ?? [],
    old = prev.world.shots ?? [];
  if (list === old) return;
  const last = list.at(-1);
  if (last && last.id.startsWith("shot") && list.length > old.length && s.busy)
    showDirector(last);
  if (
    film.getState().open &&
    !list.some((v) => v.id === film.getState().selected)
  )
    showDirector(last);
});
const lastCamera = new T.PerspectiveCamera();
export function currentFrame(time = 0) {
  return readFrame(lastCamera, time);
}
let resources:
  | {
      renderer: T.WebGLRenderer;
      scene: T.Scene;
      prepare: (c: T.Camera, t?: number) => void;
    }
  | undefined;
export function bindStage(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  prepare: (c: T.Camera, t?: number) => void,
) {
  resources = { renderer, scene, prepare };
}
export function display(camera: T.PerspectiveCamera) {
  const st = film.getState(),
    { renderer, scene, prepare } = resources!;
  const rect = st.open
    ? document.getElementById("finder")?.getBoundingClientRect()
    : null;
  const shot = activeShot();
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
  if (rect && rect.width > 0 && rect.height > 0) {
    if (shot && st.viewing) poseAt(camera, shot.frames, st.cursor);
    else camera.fov = st.lens;
    camera.aspect = rect.width / rect.height;
    renderer.setClearColor(0x12161b);
    renderer.clear();
    const y = innerHeight - rect.bottom;
    renderer.setScissor(rect.left, y, rect.width, rect.height);
    renderer.setScissorTest(true);
    renderer.setViewport(rect.left, y, rect.width, rect.height);
  } else {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = 65;
  }
  camera.updateProjectionMatrix();
  lastCamera.copy(camera);
  prepare(camera);
  renderer.render(scene, camera);
}
function makeCapture(width: number, height: number) {
  if (!resources || !state().ready) throw Error("场景还在更新，请稍候");
  const { renderer, scene, prepare } = resources;
  const camera = lastCamera.clone();
  camera.aspect = width / height;
  const target = new T.WebGLRenderTarget(width, height, { samples: 4 });
  target.texture.colorSpace = T.SRGBColorSpace;
  const pixels = new Uint8Array(width * height * 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false })!,
    data = ctx.createImageData(width, height);
  return {
    canvas,
    draw(shot: Shot | undefined, time: number) {
      if (shot) poseAt(camera, shot.frames, time);
      camera.updateProjectionMatrix();
      const previous = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        prepare(camera, shot ? time * shot.seconds : undefined);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
        for (let row = 0; row < height; row++) {
          const offset = (height - 1 - row) * width * 4;
          data.data.set(
            pixels.subarray(offset, offset + width * 4),
            row * width * 4,
          );
        }
        ctx.putImageData(data, 0, 0);
      } finally {
        renderer.setRenderTarget(previous);
      }
    },
    dispose() {
      target.dispose();
    },
  };
}
export async function picture(
  shot: Shot | undefined,
  time: number,
  width: number,
  height: number,
) {
  const cap = makeCapture(width, height);
  try {
    cap.draw(shot, time);
    return await new Promise<Blob>((ok, no) =>
      cap.canvas.toBlob(
        (blob) => (blob ? ok(blob) : no(Error("无法导出当前画面"))),
        "image/png",
      ),
    );
  } finally {
    cap.dispose();
  }
}
export function resolution(ratio: Ratio, short: number) {
  const wide = short === 768 ? 1344 : Math.round((short * 16) / 9 / 32) * 32;
  return {
    width: ratio === "16:9" ? wide : short,
    height: ratio === "9:16" ? wide : short,
  };
}
export async function previsualize(
  shot: Shot,
  frames: number,
  width: number,
  height: number,
  onProgress: (pct: number) => void,
  signal: AbortSignal,
) {
  if (!globalThis.VideoEncoder)
    throw Error("此浏览器不支持 WebCodecs，请在本机 Chrome 里导出预演");
  const { Output, Mp4OutputFormat, BufferTarget, CanvasSource } =
    await import("mediabunny");
  const cap = makeCapture(width, height);
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new BufferTarget(),
  });
  const source = new CanvasSource(cap.canvas, {
    codec: "avc",
    bitrate: 5000000,
  });
  output.addVideoTrack(source, { frameRate: 24 });
  const version = state().version;
  try {
    await output.start();
    for (let n = 0; n < frames; n++) {
      signal.throwIfAborted();
      if (version !== state().version) throw Error("场景已更改，请重新导出");
      cap.draw(shot, n / (frames - 1));
      await source.add(n / 24, 1 / 24);
      onProgress(Math.round((100 * (n + 1)) / frames));
      if (n % 5 === 0)
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    await output.finalize();
    return new Blob([output.target.buffer!], { type: "video/mp4" });
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    cap.dispose();
  }
}
export function downloadFile(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
