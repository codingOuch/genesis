import { createServer } from "vite";
import { spawn } from "node:child_process";

// Use an isolated port and browser sessions so tests cannot modify an open game.
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, open: false, hmr: false },
  logLevel: "error",
});
try {
  await server.listen();
  const endpoint = server.resolvedUrls.local[0].replace(/\/$/, "");
  for (const filename of [
    "smoke.mjs",
    "connection.test.mjs",
    "flow.mjs",
    "film.test.mjs",
    "video.test.mjs",
  ]) {
    const test = spawn(process.execPath, [filename], {
      env: { ...process.env, GENESIS_URL: endpoint, GENESIS_COMFY_RENDER: "0" },
      stdio: "inherit",
    });
    const exitCode = await new Promise((resolve, reject) => {
      test.on("error", reject);
      test.on("exit", resolve);
    });
    if (exitCode !== 0) throw Error(filename + " failed");
  }
} finally {
  await server.close();
}
