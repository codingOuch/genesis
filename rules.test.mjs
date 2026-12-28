import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  ...(process.env.GENESIS_CHROME_PATH
    ? { executablePath: process.env.GENESIS_CHROME_PATH }
    : { channel: "chrome" }),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let requests = 0;
  await page.route("**/chat/completions", async (route) => {
    requests++;
    const request = route.request().postDataJSON();
    assert.match(request.messages.at(-1).content, /日落/);
    const ops = [
      ["setTime", { hour: 17.5 }],
      ["setDayCycle", { seconds: 30 }],
      ["createRule", { trigger: "sunset", interval: 5, weather: "snow" }],
    ];
    const tool_calls = ops.map(([name, args], index) => ({
      index,
      id: `rule-${index}`,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    }));
    await route.fulfill({
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ choices: [{ delta: { tool_calls } }] })}\n\ndata: [DONE]\n\n`,
    });
  });
  const start = process.env.GENESIS_URL || "http://localhost:5173";
  const state = () =>
    page.evaluate(async () => {
      const w = await import(
        performance
          .getEntriesByType("resource")
          .find((e) => e.name.includes("/world.ts")).name
      );
      return {
        world: w.state().world,
        player: w.player,
        saveSlot: w.state().saveSlot,
      };
    });
  const run = (ops) =>
    page.evaluate(async (ops) => {
      const w = await import(
        performance
          .getEntriesByType("resource")
          .find((e) => e.name.includes("/world.ts")).name
      );
      w.run(ops.map(([name, args]) => ({ name, args })));
    }, ops);
  const settings = () => page.getByTitle("世界设置").click();
  const save = async (slot) => {
    await page.getByTitle("保存世界").click();
    await page
      .getByText(`世界已保存到本机 · 存档 ${slot}`, { exact: true })
      .waitFor();
  };
  await page.goto(start + "/#settings");
  await page.waitForSelector("canvas[data-fps]");
  await page.locator("input[type=password]").fill("test-only");
  await page.getByText("应用设置").click();
  await page.locator(".bar input").fill("让 30 秒走完一天，每到日落下雪");
  await page.locator(".bar button").click();
  await page.getByText(/1 条世界法则 · 持续演化/).waitFor();
  const z = (await state()).player.z;
  await page.keyboard.down("w");
  await page.waitForTimeout(800);
  await page.keyboard.up("w");
  assert.ok((await state()).player.z < z, "player explored in first person");
  await page
    .getByLabel("当前天气")
    .filter({ hasText: "雪" })
    .waitFor({ timeout: 30000 });
  assert.equal(requests, 1, "world rule fires without more model calls");
  await run([["setDayCycle", { seconds: 0 }]]);
  await save(1);
  await settings();
  await page.getByTitle("选择存档 2").click();
  await page.getByTitle("关闭").click();
  await run([
    ["clearRules", {}],
    ["setWeather", { weather: "rain" }],
  ]);
  await save(2);
  await page.reload();
  await page.waitForSelector("canvas[data-fps]");
  assert.equal((await state()).saveSlot, 2);
  await settings();
  await page.getByRole("button", { name: "读档", exact: true }).click();
  await page.getByText("已恢复存档 2", { exact: true }).waitFor();
  assert.equal((await state()).world.weather, "rain");
  assert.equal((await state()).world.rules.length, 0);
  await settings();
  await page.getByTitle("选择存档 1").click();
  await page.getByRole("button", { name: "读档", exact: true }).click();
  await page.getByText("已恢复存档 1", { exact: true }).waitFor();
  assert.equal((await state()).world.rules.length, 1);
  assert.equal((await state()).world.weather, "snow");
  await page.keyboard.press("Control+z");
  assert.equal(
    (await state()).world.rules.length,
    1,
    "undo must not cross save slots",
  );
  await run([
    ["setWeather", { weather: "clear" }],
    ["setTime", { hour: 17.5 }],
    ["setDayCycle", { seconds: 30 }],
  ]);
  await page
    .getByLabel("当前天气")
    .filter({ hasText: "雪" })
    .waitFor({ timeout: 30000 });
  assert.equal(requests, 1);
  assert.deepEqual(errors, []);
  console.log(
    "Browser: first-person rule activation and separate save slots passed",
  );
} finally {
  await browser.close();
}
