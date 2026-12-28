// Protocol tests are isolated from the network and do not submit GPU or paid jobs.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch({
  ...(process.env.GENESIS_CHROME_PATH
    ? { executablePath: process.env.GENESIS_CHROME_PATH }
    : { channel: "chrome" }),
  args: ["--enable-unsafe-swiftshader"],
});
const base = process.env.GENESIS_URL || "http://localhost:5173";
const page = await browser.newPage({ acceptDownloads: true });
const errors = [],
  sent = [];
let resolution = "done",
  cancelReply = false;
const cancellations = [];
page.setDefaultTimeout(12000);
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !m.location().url.includes("/api/jobs/"))
    errors.push(m.text());
});
const id = "c1461172-fe02-4806-9785-8476d91f029c";
const fixture = await readFile(".checks/preview.mp4");
const button = (name) => page.getByRole("button", { name, exact: true });
const open = async () => {
  await page.waitForSelector("canvas[data-fps]");
  await button("导演模式").click();
};
const file = (type, filename) => ({ type, filename, subfolder: "Genesis" });
const history = {
  [id]: {
    status: { completed: true },
    outputs: {
      5: { images: [file("input", "source.mp4")] },
      10: { videos: [file("temp", "thumbnail.mp4")] },
      15: { images: [file("output", "final.mp4")] },
    },
  },
};
try {
  // Browser records from LoadVideo come before SaveVideo in Comfy's real history.
  await page.context().route("**/genesis-comfy/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.includes("/progress/"))
      return r.fulfill({
        body: ": test\n\n",
        contentType: "text/event-stream",
      });
    if (u.pathname.endsWith("/history/" + id))
      return r.fulfill({ json: resolution === "done" ? history : {} });
    if (u.pathname.endsWith("/api/jobs/" + id)) {
      if (resolution === "missing")
        return r.fulfill({ status: 404, json: { error: "Job not found" } });
      return r.fulfill({ json: { status: "in_progress" } });
    }
    if (u.pathname.endsWith("/api/jobs/" + id + "/cancel")) {
      cancellations.push(r.request().method());
      return r.fulfill({ json: { cancelled: cancelReply } });
    }
    if (
      u.pathname.endsWith("/view") &&
      u.searchParams.get("type") === "output" &&
      u.searchParams.get("filename") === "final.mp4"
    )
      return r.fulfill({ body: fixture, contentType: "video/mp4" });
    if (u.pathname.includes("/object_info/"))
      return r.fulfill({ json: { [u.pathname.split("/").pop()]: {} } });
    if (u.pathname.endsWith("/upload/image"))
      return r.fulfill({ json: { name: "image.png", subfolder: "Genesis" } });
    if (u.pathname.endsWith("/prompt")) {
      sent.push(r.request().postDataJSON().prompt);
      return r.fulfill({ json: { prompt_id: id } });
    }
    errors.push(u.pathname);
    return r.abort();
  });
  await page.context().route(/^https:/, async (r) => {
    const req = r.request(),
      u = new URL(req.url());
    if (u.hostname !== "video.example.invalid") {
      errors.push("Unexpected host " + u.hostname);
      return r.abort();
    }
    if (req.method() === "GET" && u.pathname === "/api/v1/models")
      return r.fulfill({ json: { success: true, output: { models: [] } } });
    if (req.method() === "GET" && u.pathname === "/v2/query/video_generation")
      return r.fulfill({ json: { items: [] } });
    if (req.method() === "POST") {
      sent.push({
        url: u.pathname,
        body: req.postDataJSON(),
        async: req.headers()["x-dashscope-async"],
      });
      return r.fulfill({
        json: u.pathname.startsWith("/api/")
          ? { output: { task_id: id } }
          : { task_id: id },
      });
    }
    if (u.pathname.endsWith("/" + id))
      return r.fulfill({
        json: u.pathname.startsWith("/api/")
          ? {
              output: {
                task_status: "SUCCEEDED",
                video_url: "https://video.example.invalid/test.mp4",
              },
            }
          : {
              task: {
                status: "succeeded",
                content: { url: "https://video.example.invalid/test.mp4" },
              },
            },
      });
    if (u.pathname === "/test.mp4")
      return r.fulfill({ body: fixture, contentType: "video/mp4" });
    errors.push(u.pathname);
    return r.abort();
  });
  await page.goto(base);
  await page.evaluate(
    (value) => localStorage.setItem("genesis-video-pending", value),
    id,
  );
  await page.reload();
  await open();
  await button("视频生成").click();
  await page.getByTitle("继续查询").click();
  await page.locator(".job.done").waitFor();
  const video = page.locator(".clip video").first();
  assert.match(
    await video.getAttribute("src"),
    /filename=final.mp4.*type=output/,
  );
  await video.evaluate(async (v) => {
    v.muted = true;
    await v.play();
  });
  await page.waitForFunction(
    () => document.querySelector(".clip video").currentTime > 0.1,
  );
  const link = page.locator(".clip a").first();
  assert.equal(await link.getAttribute("download"), "final.mp4");
  assert.ok(
    fixture.equals(
      Buffer.from(
        await link.evaluate(async (a) => [
          ...new Uint8Array(await (await fetch(a.href)).arrayBuffer()),
        ]),
      ),
    ),
  );
  await page.reload();
  await open();
  await button("添加镜头").click();
  await button("视频生成").click();
  await video.waitFor();
  assert.equal(await page.getByTitle("继续查询").count(), 0);
  const selector = page.getByLabel("视频模型", { exact: true });
  await selector.selectOption("workflow");
  const upload = (data) =>
    page.getByLabel("导入 API 工作流").setInputFiles({
      name: "nodes.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await upload({ nodes: [] });
  await page.getByText(/需要 ComfyUI 的 API/).waitFor();
  await upload({
    1: { class_type: "CLIPTextEncode", inputs: { text: "original prompt" } },
    2: { class_type: "CLIPTextEncode", inputs: { text: "do not replace" } },
    3: { class_type: "LoadImage", inputs: { image: "source.png" } },
    4: { class_type: "LoadImage", inputs: { image: "end.png" } },
    5: {
      class_type: "VideoLatent",
      inputs: { width: 640, height: 384, length: 49 },
    },
  });
  await page.getByText(/请先绑定正向提示词/).waitFor();
  await page.getByLabel("字段 1 text").selectOption("prompt");
  await page.getByLabel("字段 3 image").selectOption("first");
  await page.getByLabel("字段 4 image").selectOption("last");
  await page.getByLabel("字段 5 length").selectOption("h3frames");
  const download = page.waitForEvent("download");
  await button("导出工作流模板").click();
  const exported = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  assert.equal(exported["1"].inputs.text, "{{prompt}}");
  assert.equal(exported["2"].inputs.text, "do not replace");
  assert.equal(exported["3"].inputs.image, "{{first}}");
  assert.equal(exported["4"].inputs.image, "{{last}}");
  assert.equal(exported["5"].inputs.width, 640);
  assert.equal(exported["5"].inputs.length, "{{h3frames}}");
  await upload(exported);
  await button("检测视频模型").click();
  await page.getByText(/3 种节点可用/).waitFor();
  await upload({
    1: {
      class_type: "TestNode",
      inputs: {
        prompt: "{{prompt}}",
        width: "{{width}}",
        image: "{{first}}",
        seed: "{{seed}}",
        length: "{{frames}}",
      },
    },
  });
  await button("检测视频模型").click();
  await page.getByText(/1 种节点可用/).waitFor();
  await button("生成视频").click();
  await page.waitForFunction(() =>
    document.querySelector(".clip a")?.innerText.includes("工作流"),
  );
  const { inputs } = sent.shift()[1];
  assert.equal(inputs.image, "Genesis/image.png");
  assert.equal(inputs.width, 576);
  assert.equal(inputs.length, 120);
  assert.ok(Number.isInteger(inputs.seed) && inputs.prompt.length > 0);
  for (const kind of ["wan", "minimax"]) {
    await selector.selectOption(kind);
    const key = page.getByPlaceholder("独立视频 API Key");
    assert.equal(await key.inputValue(), "");
    await page
      .getByLabel("视频 API 地址")
      .fill("https://video.example.invalid");
    await key.fill("offline-placeholder");
    await button("检测视频模型").click();
    await page.waitForFunction(
      () =>
        document.querySelector(".filmNote")?.textContent &&
        !document.querySelector(".filmNote")?.textContent.includes("正在检查"),
    );
    assert.match(
      await page.locator(".filmNote").innerText(),
      /已连接/,
      "Probe " +
        kind +
        " " +
        JSON.stringify(errors) +
        " " +
        (await page.locator(".filmNote").innerText()),
    );
    await button("使用云端生成").click();
    assert.equal(sent.length, 0);
    await button("确认提交计费任务").click();
    await page.waitForFunction(
      (label) => document.querySelector(".clip a")?.innerText.includes(label),
      kind === "wan" ? "百炼" : "MiniMax V2",
    );
    const req = sent.shift();
    if (kind === "wan") {
      assert.equal(
        req.url,
        "/api/v1/services/aigc/video-generation/video-synthesis",
      );
      assert.equal(req.async, "enable");
      assert.equal(req.body.model, "wan2.7-i2v");
      assert.deepEqual(
        req.body.input.media.map((m) => m.type),
        ["first_frame", "last_frame"],
      );
      assert.ok(
        req.body.input.media.every((m) =>
          m.url.startsWith("data:image/png;base64,"),
        ),
      );
      assert.equal(req.body.parameters.duration, 5);
    } else {
      assert.equal(req.url, "/v2/video_generation");
      assert.deepEqual(
        req.body.content.slice(1).map((m) => m.role),
        ["first_frame", "last_frame"],
      );
      assert.equal(req.body.duration, 5);
      assert.equal(req.body.ratio, "16:9");
    }
    assert.ok(
      !(await page.evaluate(() => JSON.stringify(localStorage))).includes(
        "offline-placeholder",
      ),
    );
  }
  resolution = "running";
  await page.evaluate(
    (id) => localStorage.setItem("genesis-video-pending", id),
    id,
  );
  await page.reload();
  await open();
  await button("视频生成").click();
  await page.getByTitle("继续查询").click();
  await page.getByTitle("取消任务").click();
  await page.getByText(/服务未确认取消/).waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("genesis-video-pending")),
    id,
  );
  cancelReply = true;
  await page.getByTitle("继续查询").click();
  await page.getByTitle("取消任务").click();
  await page.getByText("已取消任务").waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("genesis-video-pending")),
    null,
  );
  assert.deepEqual(cancellations, ["POST", "POST"]);
  resolution = "missing";
  await page.evaluate(
    (id) => localStorage.setItem("genesis-video-pending", id),
    id,
  );
  await page.reload();
  await open();
  await button("视频生成").click();
  await page.getByTitle("继续查询").click();
  await page.getByText(/找不到本机任务/).waitFor();
  await page.getByTitle("不再跟踪").click();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("genesis-video-pending")),
    null,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Passed H3 result filtering, resume, download, workflow binding, Wan and MiniMax request contracts",
  );
} finally {
  await browser.close();
}
