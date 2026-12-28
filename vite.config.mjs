import { defineConfig, normalizePath } from "vite";
import { request as httpRequest } from "node:http";
import { resolve } from "node:path";
import { streamProgress } from "./video/progress.mjs";

// Only forward the small set of endpoints used by the local renderer. Neither
// a browser-supplied host nor a workflow can change the upstream address.
const local = new Set(["::1", "127.0.0.1", "::ffff:127.0.0.1"]);
const port = Number(process.env.GENESIS_COMFY_PORT || 8080);
// A checkout may itself live under ~/.local, so only block private data
// directories belonging to this project.
const privateFolders = [".local", ".checks"].map(
  (folder) => normalizePath(resolve(folder)) + "/**",
);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("GENESIS_COMFY_PORT is invalid");
function register(server) {
  server.middlewares.use("/genesis-comfy", (req, res) => {
    const deny = (status) => {
      if (!res.headersSent) {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end("{}");
      } else res.destroy();
    };
    const host = req.headers.host || "";
    if (
      !local.has(req.socket.remoteAddress) ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
    )
      return deny(403);
    if (
      req.headers.origin &&
      req.headers.origin !== "http://" + host &&
      req.headers.origin !== "https://" + host
    )
      return deny(403);
    if (
      req.headers["sec-fetch-site"] &&
      !["same-origin", "none"].includes(req.headers["sec-fetch-site"])
    )
      return deny(403);
    const path = new URL(req.url, "http://localhost");
    const endpoint = path.pathname;
    const read = req.method === "GET" || req.method === "HEAD";
    if (read) {
      const watch = endpoint.match(/^\/progress\/([a-f0-9-]{36})$/);
      if (watch && req.method === "GET") {
        const client = path.searchParams.get("client") ?? "";
        if (!/^genesis-[a-f0-9-]{36}$/.test(client)) return deny(400);
        return streamProgress(res, port, client, watch[1]);
      }
      if (
        !/^\/(object_info\/[\w.-]{1,110}|history\/[a-zA-Z0-9-]{1,64}|api\/jobs\/[a-f0-9-]{36}|view)$/.test(
          endpoint,
        )
      )
        return deny(404);
      if (endpoint === "/view") {
        const sub = path.searchParams.get("subfolder") || "",
          file = path.searchParams.get("filename") || "";
        if (
          !/^(output|temp)$/.test(path.searchParams.get("type")) ||
          /\.\.|\\|:/.test(sub + file) ||
          sub.startsWith("/") ||
          !/^[^/]+\.(mp4|webm|mkv|mov)$/i.test(file)
        )
          return deny(400);
        path.search = new URLSearchParams({
          filename: file,
          subfolder: sub,
          type: path.searchParams.get("type"),
        }).toString();
      } else path.search = "";
    } else {
      if (
        req.method !== "POST" ||
        !req.headers.origin ||
        !(
          ["/upload/image", "/prompt"].includes(endpoint) ||
          /^\/api\/jobs\/[a-f0-9-]{36}\/cancel$/.test(endpoint)
        )
      )
        return deny(403);
      if (
        !Number(req.headers["content-length"]) ||
        Number(req.headers["content-length"]) > 64 * 1024 * 1024
      )
        return deny(413);
      const ct = req.headers["content-type"] ?? "";
      if (
        endpoint !== "/upload/image"
          ? !ct.startsWith("application/json")
          : !ct.startsWith("multipart/form-data")
      )
        return deny(400);
      path.search = "";
    }
    const headers = {};
    for (const k of ["content-type", "content-length", "range"])
      if (req.headers[k]) headers[k] = req.headers[k];
    const upstream = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: endpoint + path.search,
        method: req.method,
        headers,
        timeout: 90000,
      },
      (reply) => {
        if (reply.statusCode >= 300 && reply.statusCode < 400) {
          reply.resume();
          return deny(502);
        }
        const h = {
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "cross-origin-resource-policy": "same-origin",
        };
        for (const k of [
          "content-type",
          "content-length",
          "accept-ranges",
          "content-range",
        ])
          if (reply.headers[k]) h[k] = reply.headers[k];
        res.writeHead(reply.statusCode, h);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => deny(502));
    upstream.on("timeout", () => upstream.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
}
export default defineConfig({
  plugins: [
    {
      name: "genesis-local-renderer",
      configureServer: register,
      configurePreviewServer: register,
    },
  ],
  server: {
    fs: {
      deny: [".env", ".env.*", "**/.git/**", ...privateFolders, "*.{crt,pem}"],
    },
    watch: { ignored: privateFolders },
  },
});
