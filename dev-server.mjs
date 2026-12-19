// Local dev server wrapping the Worker fetch handler (no wrangler needed).
//   node dev-server.mjs   -> http://localhost:3211
// Set GEMINI_API_KEY in env to test the real vision path locally.
import { createServer } from "node:http";
import worker from "./worker.js";

const port = Number(process.env.PORT || 3211);
createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
  const resp = await worker.fetch(request, process.env);
  res.writeHead(resp.status, Object.fromEntries(resp.headers));
  res.end(Buffer.from(await resp.arrayBuffer()));
}).listen(port, () => console.log("wepos-photo dev server http://localhost:" + port));
