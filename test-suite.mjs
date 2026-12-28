import { createServer } from "vite";
import { spawn } from "node:child_process";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// Use an isolated port and browser sessions so tests cannot modify an open game.
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, open: false, hmr: false },
  logLevel: "error",
});
try {
  await server.listen();
  const endpoint = server.resolvedUrls.local[0].replace(/\/$/, "");
  for (const dir of [".local", ".checks"]) {
    await mkdir(dir, { recursive: true });
    const probe = dir + "/" + randomUUID() + ".txt";
    await writeFile(probe, "not-public", { flag: "wx" });
    try {
      for (const ext of ["", "?raw", "?url"]) {
        const result = await fetch(endpoint + "/" + probe + ext);
        assert.equal(result.status, 403);
        assert.ok(!(await result.text()).includes("not-public"));
      }
    } finally {
      await unlink(probe);
    }
  }
  assert.equal(
    (await fetch(endpoint + "/genesis-comfy/view?filename=clip.mp4&type=input"))
      .status,
    400,
  );
  assert.equal(
    (
      await fetch(endpoint + "/genesis-comfy/prompt", {
        method: "POST",
        headers: { Origin: "https://example.invalid" },
      })
    ).status,
    403,
  );
  console.log("Passed private directory and loopback proxy checks");
  for (const filename of [
    "simulation.test.mjs",
    "rules.test.mjs",
    "smoke.mjs",
    "connection.test.mjs",
    "flow.mjs",
    "film.test.mjs",
    "video.test.mjs",
  ]) {
    const test = spawn(
      process.execPath,
      filename === "simulation.test.mjs"
        ? ["--experimental-strip-types", filename]
        : [filename],
      {
        env: {
          ...process.env,
          GENESIS_URL: endpoint,
          GENESIS_COMFY_RENDER: "0",
        },
        stdio: "inherit",
      },
    );
    const exitCode = await new Promise((resolve, reject) => {
      test.on("error", reject);
      test.on("exit", resolve);
    });
    if (exitCode !== 0) throw Error(filename + " failed");
  }
} finally {
  await server.close();
}
