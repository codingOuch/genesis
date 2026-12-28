import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = process.env.GENESIS_URL || "http://localhost:5173";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 740 },
  });
  page.setDefaultTimeout(5000);
  const key = "offline-only-redacted";
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const received = [];
  const responses = [];
  const api = base + "/provider/v1/chat/completions";
  const call = (name, args, id = "x") => ({
    id,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  });
  const answer = (...tools) => ({
    json: {
      choices: [
        {
          finish_reason: "tool_calls",
          message: { role: "assistant", content: null, tool_calls: tools },
        },
      ],
    },
  });
  const sample = answer(call("queryWorld", { x: 0, z: 0 }));
  await page.route("**/chat/completions", async (r) => {
    const req = r.request();
    received.push({
      api: req.url(),
      body: req.postDataJSON(),
      bearer: req.headers()["authorization"] === "Bearer " + key,
    });
    const next = responses.shift();
    if (typeof next === "function") await next(r);
    else await r.fulfill(next || { status: 500 });
  });
  await page.goto(base + "/#settings");
  const status = page.locator(".probe");
  const button = page.getByText("测试连接");
  const urlField = page.locator(".model input").nth(0);
  const keyField = page.locator(".model input").nth(2);
  const check = async (resp, text) => {
    responses.push(...resp);
    await button.click();
    await status.filter({ hasText: text }).waitFor();
    assert.ok(!(await status.innerText()).includes(key));
  };
  const world = () =>
    page.evaluate(async () => {
      const mod = await import(
        performance
          .getEntriesByType("resource")
          .find((e) => e.name.includes("/world.ts")).name
      );
      return mod.state().world;
    });
  const initial = await world();
  assert.equal(initial.blank, true);
  assert.equal(initial.entities.length + initial.edits.length, 0);
  await urlField.fill("invalid");
  await check([], /格式错误/);
  await urlField.fill("https://example.invalid/?key=test");
  await check([], /查询参数/);
  assert.equal(received.length, 0);
  await urlField.fill(api + "/");
  await keyField.fill(key);
  await check([{ status: 401, body: "invalid key " + key }], /HTTP 401/);
  await check([{ status: 429, body: "quota" }], /HTTP 429/);
  await check(
    [
      {
        json: { choices: [{ message: { role: "assistant", content: "OK" } }] },
      },
    ],
    /没有按要求/,
  );
  await check(
    [answer(call("queryWorld", { x: 0, z: 0, unexpected: 1 }))],
    /参数无效/,
  );
  await check([answer(call("queryWorld", { x: 1, z: 0 }))], /坐标不正确/);
  await check([answer(call("setTime", { hour: 0 }))], /工具或坐标/);
  await check([{ body: "not-json" }], /响应格式错误/);
  await check(
    [{ body: 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n' }],
    /响应中断/,
  );
  await check(
    [
      { status: 400, body: "stream unsupported" },
      { status: 422, body: "strict schema unsupported" },
      sample,
    ],
    /JSON 兼容/,
  );
  assert.ok(
    received.every(
      (r) => r.api === api && r.bearer && r.body.tools.length === 1,
    ),
  );
  assert.equal(received.at(-1).body.stream, false);
  assert.equal(received.at(-1).body.tools[0].function.strict, undefined);
  assert.equal(received.at(-3).body.tools[0].function.strict, true);
  assert.equal(received.at(-3).body.stream, true);
  assert.deepEqual(await world(), initial);
  await page.getByText("应用设置").click();
  assert.ok(
    !JSON.stringify(
      await page.evaluate(() => ({ ...localStorage, ...sessionStorage })),
    ).includes(key),
  );

  const send = async (prompt, expected) => {
    await page.locator(".bar input").fill(prompt);
    await page.locator(".bar button").click();
    try {
      await page
        .locator("footer output:visible, .directorTip")
        .filter({ hasText: expected })
        .waitFor({ timeout: 5000 });
    } catch (e) {
      console.log("Failure", errors, await page.locator("body").innerText());
      throw e;
    }
  };
  responses.push(
    answer(call("queryWorld", { x: 5, z: -8 })),
    answer(
      call("generateStructure", {
        kind: "castle",
        x: 5,
        z: -8,
        scale: 1.25,
        yaw: 0,
      }),
    ),
  );
  await send("山脚下生成一座城堡", /castle101/);
  assert.equal(received.at(-1).body.messages.at(-1).role, "tool");
  assert.equal(received.at(-1).body.messages.at(-1).tool_call_id, "x");
  assert.equal(
    JSON.parse(received.at(-1).body.messages.at(-1).content).height,
    1,
  );
  const castle = await world();
  assert.equal(castle.entities.length, 1);
  responses.push(
    answer(
      call("surroundEntity", { kind: "river", id: "castle101", clearance: 6 }),
    ),
  );
  await send("环绕城堡挖河", /18.5 m/);
  responses.push(answer(call("scaleEntity", { id: "castle101", factor: 2 })));
  await send("尺寸翻倍", /2.5×/);
  const doubled = await world();
  assert.equal(doubled.entities.length, 1);
  assert.equal(doubled.entities[0].scale, 2.5);
  assert.equal(doubled.edits.length, 1);
  assert.equal(doubled.edits[0].r, 31);
  assert.equal(doubled.edits[0].anchor, doubled.entities[0].id);
  responses.push(
    answer(
      call("moveEntity", { id: "castle101", x: 4, z: -2 }, "a"),
      call("scaleEntity", { id: "castle101", factor: 9 }, "b"),
    ),
  );
  await send("oversize", /缩放后/);
  assert.deepEqual(await world(), doubled);
  responses.push(answer(call("moveEntity", { id: "castle101", x: 8, z: 12 })));
  await send("move", /X 8/);
  const moved = await world();
  assert.equal(moved.edits[0].x, 8);
  assert.equal(moved.edits[0].z, 12);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await world(), doubled);
  await page.keyboard.press("Control+z");
  assert.equal((await world()).edits[0].r, 18.5);
  await page.keyboard.press("Control+Shift+z");
  assert.deepEqual(await world(), doubled);
  responses.push(answer(call("removeEntity", { id: "castle101" })));
  await send("remove", /移除对象/);
  assert.equal((await world()).edits.length, 0);
  assert.equal((await world()).entities.length, 0);
  const empty = await world();
  responses.push(answer(call("moveEntity", { id: "focus", x: 2, z: 3 })));
  await send("empty focus", /当前没有选中的对象/);
  assert.deepEqual(await world(), empty);
  const build = call(
    "generateStructure",
    { kind: "castle", x: 0, z: -18, scale: 1, yaw: 0 },
    "build",
  );
  const attach = call(
    "surroundEntity",
    { id: "focus", kind: "river", clearance: 6 },
    "water",
  );
  const camera = call(
    "createShot",
    {
      id: "focus",
      motion: "orbit",
      ratio: "16:9",
      seconds: 3,
      prompt: "Confidential camera direction.",
    },
    "camera",
  );
  responses.push(
    answer(
      call("setBackdrop", { backdrop: "meadow" }, "set"),
      build,
      attach,
      camera,
    ),
  );
  await send("stage scene", /已完成 4 步/);
  const staged = await world();
  assert.equal(staged.backdrop, "meadow");
  assert.equal(staged.shots.length, 1);
  assert.equal(staged.entities[0].id, staged.shots[0].target);
  assert.equal(staged.entities[0].id, staged.edits[0].anchor);
  const white = page.getByRole("button", { name: "白模片场" });
  await white.click();
  assert.deepEqual(await world(), { ...staged, backdrop: "studio" });
  await page.getByRole("button", { name: "返回世界" }).click();
  await page.keyboard.press("Control+z");
  assert.deepEqual(await world(), staged);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await world(), empty);
  await page.keyboard.press("Control+Shift+z");
  assert.deepEqual(await world(), staged);
  responses.push(
    answer(
      call("spawnEntity", {
        kind: "tree",
        x: 0,
        z: 24,
        count: 100,
        scale: 1,
        mode: "idle",
      }),
    ),
    answer(call("queryWorld", { x: 0, z: -18 })),
    answer(call("setWeather", { weather: "fog" })),
  );
  await send("plant trees", /生成对象/);
  await send("observe", /变更天气/);
  const messages = received.at(-1).body.messages;
  const query = JSON.parse(messages.at(-1).content);
  assert.equal(query.totalEntities, 101);
  assert.ok(query.entities.length <= 10);
  assert.equal(query.entities[0].id, staged.entities[0].id);
  assert.ok(messages[0].content.includes(staged.entities[0].id));
  assert.ok(messages[0].content.length < 8000);
  assert.ok(
    !JSON.stringify(messages).includes("Confidential camera direction."),
  );
  await page.reload();
  await page.getByTitle("世界设置").click();
  assert.equal(await keyField.inputValue(), "");
  assert.equal(await urlField.inputValue(), base + "/provider/v1");
  let unblock;
  const waiting = new Promise((r) => {
    unblock = r;
  });
  responses.push(async (r) => {
    await waiting;
    await r.fulfill(sample).catch(() => {});
  });
  await button.click();
  await page.getByText("取消测试").click();
  unblock();
  assert.equal(await status.count(), 0);
  // Isolate the local capability path. Simulate a model that returns its
  // earlier operation together with the remaining work on the next round.
  await page.route("**/api/show", (r) =>
    r.fulfill({ json: { thinking: { default: true, values: [true, false] } } }),
  );
  await urlField.fill("http://127.0.0.1:11434/v1");
  await page.getByText("应用设置").click();
  responses.push(answer(build), answer({ ...build, id: "replay" }, attach), {
    json: { choices: [{ message: { role: "assistant", content: "OK" } }] },
  });
  await send("local staged plan", /已完成 2 步/);
  assert.equal(received.at(-1).body.reasoning_effort, "none");
  assert.equal((await world()).entities.length, 1);
  assert.equal((await world()).edits[0].anchor, "castle101");
  const receipt = {
    json: {
      choices: [
        { message: { role: "assistant", content: "Applied: castle101 · 2×" } },
      ],
    },
  };
  responses.push(
    receipt,
    answer(call("scaleEntity", { id: "castle101", factor: 2 })),
  );
  await send("放大刚才的目标", /当前大小 2×/);
  assert.equal(received.at(-2).body.reasoning_effort, "none");
  assert.equal(received.at(-1).body.reasoning_effort, undefined);
  assert.ok(
    !JSON.stringify(received.at(-1).body.messages).includes("Applied:"),
  );
  assert.equal((await world()).edits[0].r, 26);
  responses.push(receipt, receipt);
  await send("text only", /未修改世界/);
  assert.equal((await world()).entities[0].scale, 2);
  assert.equal(responses.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "Passed: probe, rejection, redaction, fallback, query round, atomic failure, linked edits, history, cancellation, meadow staging, bounded context, local replay",
  );
} finally {
  await browser.close();
}
