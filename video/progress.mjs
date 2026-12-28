// Read only progress events for one Genesis job. No graph, input media, model
// paths, exception details or preview images are sent on this stream.
export function streamProgress(res, port, client, id) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.write(": connected\n\n");
  if (typeof WebSocket === "undefined") {
    res.end();
    return;
  }
  const ws = new WebSocket(
    "ws://127.0.0.1:" + port + "/ws?clientId=" + encodeURIComponent(client),
  );
  const send = (data) => {
    if (!res.writableEnded) res.write("data: " + JSON.stringify(data) + "\n\n");
  };
  ws.onmessage = ({ data: text }) => {
    if (typeof text !== "string" || text.length > 4000) return;
    try {
      const { type, data } = JSON.parse(text);
      if (!data || (data.prompt_id && data.prompt_id !== id)) return;
      if (type !== "executing" && type !== "progress") return;
      const node = String(data.node ?? "");
      if (!/^[a-zA-Z0-9_:-]{1,64}$/.test(node)) return;
      if (type === "executing") send({ node });
      else if (
        Number.isFinite(data.value) &&
        Number.isFinite(data.max) &&
        data.max > 0
      )
        send({ node, value: data.value, max: data.max });
    } catch {
      /* ignore non-progress messages */
    }
  };
  ws.onerror = ws.onclose = () => res.end();
  const keepAlive = setInterval(() => res.write(": heartbeat\n\n"), 15000);
  res.once("close", () => {
    clearInterval(keepAlive);
    ws.close();
  });
}
