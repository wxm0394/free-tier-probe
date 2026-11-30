const http = require("http");
const crypto = require("crypto");
const { once } = require("events");

// 1 MiB of random bytes, reused for every chunk (incompressible, cheap).
const CHUNK = crypto.randomBytes(1024 * 1024);
const MAX_MB = 5120;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("free-tier-probe: OK\n/big?mb=1024 streams N MiB of random bytes\n");
    return;
  }
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok\n");
    return;
  }
  if (url.pathname === "/big") {
    let mb = parseInt(url.searchParams.get("mb") || "1024", 10);
    if (!Number.isFinite(mb) || mb < 1) mb = 1024;
    if (mb > MAX_MB) mb = MAX_MB;
    const total = mb * 1024 * 1024;
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": total,
      "cache-control": "no-store",
    });
    let remaining = total;
    try {
      while (remaining > 0) {
        const n = Math.min(remaining, CHUNK.length);
        remaining -= n;
        if (!res.write(n === CHUNK.length ? CHUNK : CHUNK.subarray(0, n))) {
          await once(res, "drain");
        }
      }
      res.end();
    } catch {
      // client went away; nothing to do
    }
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found\n");
});

const port = parseInt(process.env.PORT || "3000", 10);
server.listen(port, "0.0.0.0", () => {
  console.log(`free-tier-probe listening on ${port}`);
});
