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
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  const plans = [
    [
      ["generateStructure", { x: 0, z: 21, kind: "wall", scale: 1, yaw: 0 }],
      ["setWeather", { weather: "snow" }],
    ],
    [["modifyEntity", { id: "wall101", scale: 1.5 }]],
    [
      ["setWeather", { weather: "rain" }],
      ["setPhysics", { gravity: -10, speed: 9 }],
    ],
  ];
  let n = 0;
  await page.route("**/v1/chat/completions", async (route) => {
    const req = route.request().postDataJSON();
    assert.ok(req.tools.every((t) => t.function.strict));
    assert.ok(req.messages[0].content.includes("forward"));
    const delta =
      req.messages.at(-1).role === "tool"
        ? [{ content: "完成操作" }]
        : plans[n++].flatMap(([name, args], index) => [
            {
              tool_calls: [
                { index, id: "id" + index, function: { name, arguments: "{" } },
              ],
            },
            {
              tool_calls: [
                {
                  index,
                  function: { arguments: JSON.stringify(args).slice(1) },
                },
              ],
            },
          ]);
    await route.fulfill({
      contentType: "text/event-stream",
      body:
        delta
          .map(
            (d) =>
              "data: " + JSON.stringify({ choices: [{ delta: d }] }) + "\n\n",
          )
          .join("") + "data: [DONE]\n\n",
    });
  });
  await page.goto(process.env.GENESIS_URL || "http://localhost:5173");
  await page.waitForSelector("canvas[data-fps]");
  const world = () =>
    page.evaluate(async () => {
      const { state, player } = await import(
        performance
          .getEntriesByType("resource")
          .find((e) => e.name.includes("/world.ts")).name
      );
      return { ...state(), player };
    });
  const cmd = async (s) => {
    await page.locator(".bar input").fill(s);
    await page.locator(".bar button").click();
    await page.waitForTimeout(400);
    await page.waitForFunction(
      async () =>
        !(
          await import(
            performance
              .getEntriesByType("resource")
              .find((e) => e.name.includes("/world.ts")).name
          )
        ).state().busy,
    );
  };
  const holdUntil = async (key, axis, target, direction) => {
    await page.keyboard.down(key);
    try {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const actual = (await world()).player[axis];
        if (direction === "above" ? actual > target : actual < target)
          return actual;
        await page.waitForTimeout(100);
      }
      throw Error(`Timed out waiting for ${axis} ${direction} ${target}`);
    } finally {
      await page.keyboard.up(key);
    }
  };
  await page.waitForTimeout(850);
  console.log("fps", await page.locator("canvas").getAttribute("data-fps"));
  await page.screenshot({ path: ".checks/preview.jpg", quality: 94 });
  // Pointer lock is asynchronous and software Chromium may drop the first
  // relative event. Retry actual pointer capture, never synthesize yaw.
  for (
    let attempt = 0;
    attempt < 3 && (await world()).player.yaw === 0;
    attempt++
  ) {
    await page.mouse.click(640, 360);
    await page.waitForFunction(() => !!document.pointerLockElement);
    for (let i = 0; i < 4 && (await world()).player.yaw === 0; i++) {
      await page.mouse.move(701 + i * 11, 399 + i * 4, { steps: 4 });
      await page.waitForTimeout(250);
    }
    await page.evaluate(() => document.exitPointerLock());
    await page.waitForFunction(() => !document.pointerLockElement);
  }
  assert.notEqual((await world()).player.yaw, 0);
  await page.reload();
  await page.waitForSelector("canvas[data-fps]");
  await page.getByTitle("世界设置").click();
  await page.locator("input[type=password]").fill("test-only");
  await page.getByText("应用设置").click();
  await cmd("在面前建墙并下雪");
  assert.equal((await world()).world.weather, "snow");
  await cmd("加大刚建的墙");
  assert.equal((await world()).world.entities.at(-1).scale, 1.5);
  await cmd("非法操作测试");
  assert.equal((await world()).world.weather, "snow");
  await holdUntil("w", "z", 22.8, "below");
  await page.keyboard.down("w");
  await page.waitForTimeout(800);
  await page.keyboard.up("w");
  const z = (await world()).player.z;
  console.log("blocked z", z);
  assert.ok(z > 21.8 && z < 23);
  await page.getByTitle("保存世界").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Control+z");
  assert.equal((await world()).world.entities.at(-1).scale, 1);
  await page.keyboard.press("Control+Shift+z");
  assert.equal((await world()).world.entities.at(-1).scale, 1.5);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await holdUntil("w", "z", 21, "below");
  assert.ok((await world()).player.z < 21);
  const y = (await world()).player.y;
  await holdUntil("Space", "y", y + 0.4, "above");
  console.log("jump", y, (await world()).player.y);
  assert.ok((await world()).player.y > y + 0.4);
  await page.keyboard.press("f");
  assert.equal((await world()).world.fly, true);
  const flightHeight = await holdUntil("Space", "y", y + 4, "above");
  assert.ok(flightHeight > y + 4);
  assert.equal((await world()).world.fly, true);
  await page.keyboard.press("v");
  assert.equal((await world()).god, true);
  await page.reload();
  await page.waitForSelector("canvas[data-fps]");
  await page.getByTitle("世界设置").click();
  await page.getByRole("button", { name: "读档", exact: true }).click();
  await page.getByText(/已恢复存档/).waitFor();
  assert.equal((await world()).world.entities.at(-1).scale, 1.5);
  await page.evaluate(async () => {
    const { run } = await import(
      performance
        .getEntriesByType("resource")
        .find((e) => e.name.includes("/world.ts")).name
    );
    run([
      {
        name: "generateTerrain",
        args: { kind: "mountain", x: -15, z: 0, radius: 12, height: 17 },
      },
      {
        name: "generateForest",
        args: { x: 10, z: -10, radius: 9, count: 40, scale: 1 },
      },
      {
        name: "spawnEntity",
        args: {
          x: 3,
          z: -10,
          kind: "knight",
          count: 10,
          scale: 1,
          mode: "wander",
        },
      },
    ]);
  });
  await page.waitForFunction(
    async () =>
      (
        await import(
          performance
            .getEntriesByType("resource")
            .find((e) => e.name.includes("/world.ts")).name
        )
      ).state().ready,
  );
  assert.deepEqual(errors, []);
  console.log("passed");
} finally {
  await browser.close();
}
