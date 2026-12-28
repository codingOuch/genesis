import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const out = ".checks";
await mkdir(out, { recursive: true });
const base = process.env.GENESIS_URL || "http://localhost:4173";
const browser = await chromium.launch({
  ...(process.env.GENESIS_CHROME_PATH
    ? { executablePath: process.env.GENESIS_CHROME_PATH }
    : { channel: "chrome" }),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 768 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  let n = 0;
  const steps = [
    ["queryWorld", { x: 0, z: 0 }],
    ["generateStructure", { kind: "castle", x: 0, z: -18, scale: 1, yaw: 0 }],
    ["surroundEntity", { id: "castle101", kind: "river", clearance: 6 }],
    ["scaleEntity", { id: "castle101", factor: 2 }],
  ];
  await page.route("**/chat/completions", async (route) => {
    const req = route.request().postDataJSON();
    if (n === 0) {
      assert.equal(req.tools.length, 1);
      assert.equal(req.tools[0].function.name, "queryWorld");
      assert.ok(!JSON.stringify(req.messages).includes("entities"));
    } else {
      assert.equal(req.messages.at(-1).role, "user");
      assert.ok(req.messages[0].content.includes('"blank":true'));
      if (n > 1)
        assert.ok(req.messages[0].content.includes('"focus":"castle101"'));
      if (n === 3)
        assert.ok(req.messages[0].content.includes('"anchor":"castle101"'));
    }
    const [name, args] = steps[n++];
    const deltas = [
      {
        tool_calls: [
          {
            id: "op" + n,
            index: 0,
            type: "function",
            function: { name, arguments: "{" },
          },
        ],
      },
      {
        tool_calls: [
          { index: 0, function: { arguments: JSON.stringify(args).slice(1) } },
        ],
      },
    ];
    await route.fulfill({
      contentType: "text/event-stream",
      body:
        deltas
          .map(
            (d) =>
              "data: " + JSON.stringify({ choices: [{ delta: d }] }) + "\n\n",
          )
          .join("") + "data: [DONE]\n\n",
    });
  });
  await page.goto(base + "/#settings");
  await page.waitForSelector("canvas[data-fps]");
  const shot = async (name) => {
    await page.waitForTimeout(1000);
    await page.screenshot({ path: out + "/" + name + ".jpg", quality: 94 });
  };
  await page.locator("input[type=password]").fill("offline-only");
  await page.getByText("测试连接").click();
  await page.getByText(/连接成功/).waitFor({ timeout: 5000 });
  await shot("settings");
  await page.getByText("应用设置").click();
  const cmd = async (prompt, expected, file) => {
    await page.locator(".bar input").fill(prompt);
    await page.locator(".bar button").click();
    const result = page.locator("output").filter({ hasText: expected });
    await result.waitFor({ timeout: 5000 });
    console.log(prompt, "=>", await result.innerText());
    await shot(file);
  };
  await cmd("在前方建造一座城堡", "城堡 castle101", "castle");
  await cmd("在城堡周围生成一条河流", "环河半径 16 m", "river");
  await cmd("将刚才的城堡扩大两倍", "当前大小 2×", "double");
  await page.getByTitle("上帝视角 V").click();
  await shot("overhead");
  await page.getByTitle("世界设置").click();
  await page.getByText(/当前世界 · 1 个对象/).click();
  assert.match(
    await page.locator(".objects p").innerText(),
    /castle101.*?2×[\s\S]*环河半径 26 m/,
  );
  await page.getByText("撤销").click();
  await page.getByTitle("世界设置").click();
  await page.getByText(/当前世界 · 1 个对象/).click();
  assert.match(
    await page.locator(".objects p").innerText(),
    /castle101.*?1×[\s\S]*环河半径 16 m/,
  );
  await page.getByText("重做").click();
  await page.getByTitle("世界设置").click();
  await page.getByText("重置").click();
  await page.waitForSelector("output", { state: "hidden", timeout: 7000 });
  await page.getByTitle("世界设置").click();
  assert.equal(await page.locator(".objects").count(), 0);
  assert.equal(n, 4);
  assert.deepEqual(errors, []);
  console.log("Offline protocol/render regression passed");
} finally {
  await browser.close();
}
