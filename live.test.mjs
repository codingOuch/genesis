// Explicit opt-in. No request interception. This runs against a real local
// language model in a disposable browser profile. No credentials are needed.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const base = process.env.GENESIS_URL || "http://localhost:5173";
const endpoint = process.env.GENESIS_LLM_URL || "http://127.0.0.1:11434/v1";
const model = process.env.GENESIS_LLM_MODEL || "gemma4:26b";
for (const url of [base, endpoint]) {
  const u = new URL(url);
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash,
    "This test is for local services only",
  );
}
const mode = process.env.GENESIS_REFERENCE_MODE || "motion";
assert.ok(["motion", "pair", "reference", "frame", "workflow"].includes(mode));
const meadow = process.env.GENESIS_SCENE === "meadow";
const out = meadow
  ? ".checks/meadow-" + mode
  : mode === "motion"
    ? ".checks/live"
    : ".checks/live-" + mode;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 850 } });
const errors = [];
let requests = 0;
page.setDefaultTimeout(12000);
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("response", (res) => {
  if (res.url().endsWith("/chat/completions")) {
    requests++;
    console.log(
      "Chat Completions",
      res.status(),
      res.headers()["content-type"],
    );
  }
});
const photo = async (name) => {
  await page.waitForTimeout(850);
  await page.screenshot({ path: out + "/" + name + ".jpg", quality: 94 });
};
const button = (name) => page.getByRole("button", { name, exact: true });
async function objects() {
  await page.getByTitle("世界设置").click();
  await page.locator(".objects summary").click();
  const lines = await page.locator(".objects p").allTextContents();
  await page.getByTitle("关闭", { exact: true }).click();
  return lines;
}
async function prompt(text, filename) {
  const start = Date.now();
  const previous = requests;
  await page.getByLabel("创世指令").fill(text);
  await page.getByTitle("创造", { exact: true }).click();
  await page
    .locator('.bar button[title="创造"]')
    .waitFor({ state: "attached", timeout: 285000 });
  const feedback = await page
    .locator("footer output")
    .textContent({ timeout: 2500 });
  console.log(
    text,
    "→",
    feedback,
    ((Date.now() - start) / 1000).toFixed(1) + "s",
  );
  await photo(filename);
  assert.ok(requests > previous);
  assert.ok(!feedback.includes("未修改世界"), feedback);
}
try {
  await page.goto(base + "/#settings");
  await page.waitForSelector("canvas[data-fps]");
  const inputs = page.locator(".model input");
  if (endpoint === "http://127.0.0.1:11434/v1") {
    await button("本机 Ollama").click();
    await page.getByText(/已发现 .* 个本机模型/).waitFor();
    assert.equal(await inputs.nth(0).inputValue(), endpoint);
  } else await inputs.nth(0).fill(endpoint);
  await inputs.nth(1).fill(model);
  await button("测试连接").click();
  const probe = page.locator(".probe.ok,.probe.error");
  await probe.waitFor({ timeout: 250000 });
  const status = await probe.innerText();
  console.log(model, status);
  assert.match(status, /连接成功/);
  await photo("probe");
  await button("应用设置").click();
  let id, scaled;
  if (meadow) {
    await prompt(
      "切换到山野草甸外景，在前方建一座中世纪城堡，用护城河环绕它，然后为它创建一个 3 秒的横屏环绕镜头。阳光洒在红色尖顶和碧蓝河面上，旗帜随风飘动。",
      "staged",
    );
    await page.locator(".director").waitFor();
    assert.equal(await button("山野草甸").getAttribute("aria-pressed"), "true");
    id = await page.getByLabel("拍摄主体").inputValue();
    assert.match(id, /^castle\d+$/);
    await button("返回世界").click();
    const start = await objects();
    assert.ok(
      start.some((line) => line.startsWith(id) && line.includes("环河半径")),
      start.join(),
    );
    await prompt(
      "在刚才城堡的东西两侧各生成一片森林，中心分别距城堡 28 米，每片半径 10 米，各 35 棵树，避开护城河。",
      "forests",
    );
    scaled = await objects();
    assert.equal(scaled.filter((line) => line.startsWith("forest")).length, 2);
    await button("导演模式").click();
    await photo("director");
  } else {
    await prompt("在前方建造一座中世纪城堡。", "castle");
    const initial = await objects();
    assert.equal(initial.length, 1);
    id = initial[0].match(/castle\d+/)?.[0];
    assert.ok(id && initial[0].includes("1×"), initial[0]);
    await prompt("在城堡周围生成一条河流。", "river");
    const moat = await objects();
    assert.equal(moat.length, 1);
    assert.ok(moat[0].startsWith(id) && moat[0].includes("环河半径"), moat[0]);
    const radius = (line) => Number(line.match(/环河半径 ([\d.]+) m/)[1]);
    await prompt("将刚才的城堡扩大两倍。", "double");
    scaled = await objects();
    assert.equal(scaled.length, 1);
    assert.ok(scaled[0].startsWith(id) && scaled[0].includes("2×"), scaled[0]);
    assert.equal(radius(scaled[0]) - radius(moat[0]), 10);
    await page.getByTitle("上帝视角 V").click();
    await photo("overhead");
    console.log([...initial, ...moat, ...scaled]);
    await prompt(
      "为刚才的城堡创建一个 3 秒的横屏环绕镜头，保持白色背景，旗帜轻轻飘动。",
      "director",
    );
  }
  await page.locator(".director").waitFor();
  assert.equal(await page.getByLabel("镜头时长").inputValue(), "3");
  assert.equal(await page.getByLabel("画幅").inputValue(), "16:9");
  assert.ok((await page.locator(".shotList").innerText()).includes("环绕"));
  assert.equal(await page.getByLabel("拍摄主体").inputValue(), id);
  const download = page.waitForEvent("download", { timeout: 60000 });
  await button("导出预演").click();
  await (await download).saveAs(out + "/preview.mp4");
  await button("视频生成").click();
  const text = await page.getByLabel("视频提示词").inputValue();
  assert.ok(text.trim());
  console.log("Shot prompt:", text);
  await button("返回世界").click();
  await page.getByTitle("保存世界").click();
  await page.getByText("世界已保存到本机").waitFor();
  await page.reload();
  await page.waitForSelector("canvas[data-fps]");
  await page.getByTitle("世界设置").click();
  await button("读档").click();
  assert.deepEqual(await objects(), scaled);
  await button("导演模式").click();
  await page.locator(".shotList button").first().waitFor();
  assert.equal(await page.locator(".shotList button").count(), 1);
  if (meadow)
    assert.equal(await button("山野草甸").getAttribute("aria-pressed"), "true");
  await page.locator(".directorTip").waitFor({ state: "hidden" });
  await photo("saved-shot");
  if (process.env.GENESIS_COMFY_RENDER === "1") {
    await button("视频生成").click();
    const release = button("为视频释放 Ollama 显存");
    if (await release.count()) {
      await release.click();
      const result = page.getByText(
        /已卸载本机语言模型|当前语言模型未占用显存|未能释放显存/,
      );
      await result.waitFor({ timeout: 26000 });
      const feedback = await result.innerText();
      console.log(feedback);
      assert.ok(!feedback.includes("未能释放"));
    }
    assert.equal(
      await page.getByLabel("视频模型", { exact: true }).inputValue(),
      "local",
    );
    if (mode === "workflow") {
      await page
        .getByLabel("视频模型", { exact: true })
        .selectOption("workflow");
      await page
        .getByLabel("导入 API 工作流")
        .setInputFiles("examples/minimax-h3-fl2va.json");
      await button("导出工作流模板").waitFor();
    } else await page.getByLabel("参考方式").selectOption(mode);
    await page
      .getByLabel("输入尺寸")
      .selectOption(process.env.GENESIS_SHORT_EDGE || "320");
    await button("检测视频模型").click();
    await page
      .getByText(
        mode === "workflow"
          ? /已连接 · \d+ 种节点可用/
          : ["motion", "reference"].includes(mode)
            ? /已连接 · H3 Ref2VA/
            : /已连接 · H3 FL2VA/,
      )
      .waitFor();
    await button("生成视频").click();
    const job = page.locator(".job");
    await page
      .locator(".job.rendering,.job.error,.job.done")
      .waitFor({ timeout: 90000 });
    if (await page.locator(".job.error").count())
      throw Error(await job.innerText());
    const id = await job.locator("small").getAttribute("title");
    console.log("H3 task", id);
    await writeFile(out + "/job-id.txt", id);
    await photo("submitted");
    await page.reload();
    await page.waitForSelector("canvas[data-fps]");
    await open();
    await button("视频生成").click();
    const steps = new Set();
    page.on("console", (msg) => {
      const line = msg.text();
      if (line.startsWith("step:") && !steps.has(line)) {
        steps.add(line);
        console.log(line);
      }
    });
    await page.evaluate(() => {
      const job = document.querySelector(".job");
      if (!job) return;
      new MutationObserver(() => {
        const stage = job.querySelector("div")?.firstChild?.textContent;
        if (stage) console.info("step:" + stage);
      }).observe(job, { subtree: true, childList: true, characterData: true });
    });
    if (await page.getByTitle("继续查询").count())
      await page.getByTitle("继续查询").click();
    await page
      .locator(".clip video,.job.error")
      .first()
      .waitFor({ timeout: 1800000 });
    if (await page.locator(".job.error").count())
      throw Error(await job.innerText());
    const vid = page.locator(".clip video").first();
    await vid.scrollIntoViewIfNeeded();
    assert.match(await vid.getAttribute("src"), /type=output/);
    await vid.evaluate(async (v) => {
      v.muted = true;
      await v.play();
    });
    await page.waitForFunction(
      () => document.querySelector(".clip video").currentTime > 0.5,
    );
    console.log(
      "Playing H3",
      await vid.evaluate((v) => [
        v.videoWidth,
        v.videoHeight,
        v.duration,
        v.currentTime,
      ]),
    );
    await photo("rendered");
    await writeFile(out + "/steps.txt", [...steps].join("\n"));
    const saved = page.waitForEvent("download");
    await page.locator(".clip a").first().click();
    await (await saved).saveAs(out + "/genesis-h3.mp4");
  }
  assert.deepEqual(errors, []);
  console.log("Live model + persistent shot passed", requests, "real requests");
} catch (e) {
  await page
    .screenshot({ path: out + "/failure.jpg", quality: 90 })
    .catch(() => {});
  console.error(errors);
  throw e;
} finally {
  await browser.close();
}
async function open() {
  await page.getByTitle("世界设置").click();
  await button("读档").click();
  await page.getByText("已恢复存档").waitFor();
  await button("导演模式").click();
}
