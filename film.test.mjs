import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const live = process.env.GENESIS_COMFY_RENDER === "1";
const browser = await chromium.launch({
  ...(process.env.GENESIS_CHROME_PATH
    ? { executablePath: process.env.GENESIS_CHROME_PATH }
    : { channel: "chrome" }),
  args: ["--enable-unsafe-swiftshader"],
});
await mkdir(".checks", { recursive: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 850 },
    acceptDownloads: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const shot = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: ".checks/" + name + ".jpg", quality: 92 });
  };
  await page.goto(process.env.GENESIS_URL || "http://localhost:5173");
  await page.waitForSelector("canvas[data-fps]");
  await page.evaluate(async () => {
    const { run } = await import(
      performance
        .getEntriesByType("resource")
        .find((e) => e.name.includes("/world.ts")).name
    );
    run([
      {
        name: "generateStructure",
        args: { kind: "castle", scale: 1, x: 0, z: -18, yaw: 0 },
      },
      {
        name: "surroundEntity",
        args: { kind: "river", id: "castle101", clearance: 6 },
      },
    ]);
  });
  await page.waitForTimeout(1200);
  await button("导演模式").click();
  await button("添加镜头").click();
  await page.getByLabel("镜头时长").selectOption("3");
  await shot("director");
  const format = page.getByLabel("画幅");
  await format.selectOption("9:16");
  await shot("director-portrait");
  const portrait = await page.locator("#finder").boundingBox();
  assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < 0.01);
  await format.selectOption("16:9");
  await page.evaluate(async () => {
    const { run, state, undo } = await import(
      performance
        .getEntriesByType("resource")
        .find((e) => e.name.includes("/world.ts")).name
    );
    const initial = state().world.shots[0];
    run([{ name: "scaleEntity", args: { id: "castle101", factor: 2 } }]);
    const updated = state().world.shots[0];
    if (
      initial.id !== updated.id ||
      initial.frames[0].position[1] >= updated.frames[0].position[1]
    )
      throw Error("Auto shot did not follow scale");
    undo();
  });
  await page.waitForTimeout(750);
  await page.getByTitle("播放运镜").click();
  await page.waitForTimeout(720);
  const timeline = page.getByLabel("运镜时间轴");
  assert.ok(+(await timeline.inputValue()) > 0);
  await page.getByTitle("暂停").click();
  const snapshot = page.waitForEvent("download");
  await page.getByTitle("导出当前画面").click();
  await (await snapshot).saveAs(".checks/keyframe.png");
  const movie = page.waitForEvent("download", { timeout: 60000 });
  await button("导出预演").click();
  await (await movie).saveAs(".checks/preview.mp4");
  await button("视频生成").click();
  const description = page.getByLabel("视频提示词");
  await description.fill(
    "A smooth aerial camera arcs around a stylized miniature medieval castle with ochre stone battlements and scarlet rooftops, isolated on a soft white studio background. The flags flutter gently and sunlight shimmers on the circular blue moat. Maintain the camera path, architecture and framing from the reference. One continuous polished low-poly fantasy shot. No text.",
  );
  await description.blur();
  await page.getByLabel("参考方式").selectOption("motion");
  await shot("render-panel");
  if (live) {
    await button("检测视频模型").click();
    await page.getByText(/已连接 · H3 Ref2VA/).waitFor();
    await button("生成视频").click();
    await page
      .locator(".job.rendering,.job.error,.job.done")
      .waitFor({ timeout: 90000 });
    const job = page.locator(".job");
    console.log(await job.innerText());
    if (await page.locator(".job.error").count())
      throw Error(await job.innerText());
    const id = await job.locator("small").getAttribute("title");
    await writeFile(".checks/job-id.txt", id);
    console.log("Local render submitted", id);
    await shot("rendering");
    await page
      .locator(".clip video,.job.error")
      .first()
      .waitFor({ timeout: 1500000 });
    if (await page.locator(".job.error").count())
      throw Error(await job.innerText());
    const vid = page.locator(".clip video").first();
    await vid.scrollIntoViewIfNeeded();
    await vid.evaluate(async (v) => {
      v.muted = true;
      await v.play();
    });
    await page.waitForTimeout(1200);
    const details = await vid.evaluate((v) => [
      v.videoWidth,
      v.videoHeight,
      v.duration,
      v.currentTime,
    ]);
    console.log("Video playback", details);
    assert.ok(details[0] > 0 && details[2] > 0 && details[3] > 0);
    await shot("rendered");
    assert.ok((await vid.getAttribute("src")).includes("type=output"));
    const file = page.waitForEvent("download");
    await page.locator(".clip a").first().click();
    await (await file).saveAs(".checks/generated.mp4");
  } else {
    await button("镜头").click();
    await page.getByTitle("新建当前取景").click();
    assert.equal(await page.locator(".shotList button").count(), 2);
    await button("删除镜头").click();
    assert.equal(await page.locator(".shotList button").count(), 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("director-mobile");
    const rect = await page
      .locator(".filmTop")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(rect <= 1, "Mobile top bar overflow " + rect);
  }
  assert.deepEqual(errors, []);
  console.log("Passed camera and export tests");
} catch (e) {
  console.error(String(e));
  const page = browser.contexts()[0]?.pages()[0];
  if (page) console.log((await page.locator("body").innerText()).slice(-550));
  process.exitCode = 1;
} finally {
  await browser.close();
}
