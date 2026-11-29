import service from "./service.ts";

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>free-tier-probe</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:10vh auto;padding:0 20px;color:#222}code{background:#f0f0f0;padding:2px 6px;border-radius:4px}</style>
</head>
<body>
<h1>free-tier-probe: OK</h1>
<p>This is a minimal test app deployed to verify a free hosting tier actually runs.</p>
<p>Served from: <code id="host">?</code></p>
<p>Time (client): <code id="time">?</code></p>
<script>
document.getElementById('host').textContent = window.location.host;
document.getElementById('time').textContent = new Date().toISOString();
</script>
</body>
</html>`;

Bun.serve({
  port: service.port(),
  hostname: "0.0.0.0",
  fetch: () =>
    new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } }),
});
