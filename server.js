// Static server for the CyberSim (DEAD AIR) Vite build.
// Zero dependencies: serves dist/ with SPA fallback to index.html.
// Used by the Uppcoder Express deployment (see startup-app.sh).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIST = path.join(__dirname, 'dist');
const PORT = parseInt(process.env.PORT || process.env.APP_PORT || '8000', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/health') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
    // Prevent path traversal: stay inside dist/.
    const resolved = path.normalize(path.join(DIST, pathname));
    if (!resolved.startsWith(DIST)) return send(res, 403, 'text/plain; charset=utf-8', 'forbidden');
    let file = resolved;
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) file = path.join(DIST, 'index.html'); // SPA fallback
    const ext = path.extname(file).toLowerCase();
    const body = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
    });
    res.end(body);
  } catch (e) {
    send(res, 500, 'text/plain; charset=utf-8', 'internal error');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CyberSim static server listening on 0.0.0.0:${PORT} (dist=${DIST})`);
});
