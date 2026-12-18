import fs from "node:fs";
import os from "node:os";
import dns from "node:dns/promises";
import service from "./service.ts";

// BEGIN SHARED-PROBE-CORE
// Duplicated verbatim in src/server.ts and infrlo/server.js (Infrlo edition
// must stay zero-dependency single-file for subtree-split deploys).
// Edit both copies; scripts/check-sync.mjs fails if they drift.
/** @type {string} */
const EGRESS_USER_AGENT =
  "free-tier-probe/1.0 (self-test; +https://github.com/wxm0394/free-tier-probe)";

/**
 * @param {string | null} raw cgroup memory.max / memory.limit_in_bytes
 * @returns {number | "max" | null} limit in MiB; >= 1 TiB means unconstrained (cgroup v1)
 */
// @ts-ignore -- types in JSDoc above; shared verbatim with the JS edition
function parseMemLimitMB(raw) {
  if (!raw) return null;
  if (raw === "max") return "max";
  const bytes = Number(raw);
  return Number.isFinite(bytes) && bytes > 0 && bytes < 1099511627776
    ? Math.round((bytes / 1048576) * 10) / 10
    : "max";
}

/**
 * @param {string | null} cpuMaxRaw cgroup v2 cpu.max
 * @param {string | null} v1QuotaRaw cgroup v1 cpu.cfs_quota_us
 * @param {string | null} v1PeriodRaw cgroup v1 cpu.cfs_period_us
 * @returns {number | "max" | null} CPU quota in cores
 */
// @ts-ignore -- types in JSDoc above; shared verbatim with the JS edition
function parseCpuQuotaCores(cpuMaxRaw, v1QuotaRaw, v1PeriodRaw) {
  if (cpuMaxRaw) {
    const [quotaStr, periodStr] = cpuMaxRaw.split(/\s+/);
    if (quotaStr === "max") return "max";
    const quota = Number(quotaStr);
    const period = Number(periodStr) || 100000;
    return Number.isFinite(quota) && quota > 0
      ? Math.round((quota / period) * 100) / 100
      : null;
  }
  const v1Quota = Number(v1QuotaRaw);
  const v1Period = Number(v1PeriodRaw) || 100000;
  if (!Number.isFinite(v1Quota) || v1QuotaRaw === null) return null;
  return v1Quota < 0 ? "max" : Math.round((v1Quota / v1Period) * 100) / 100;
}

/**
 * Constant-time token comparison.
 * @param {string | null | undefined} provided
 * @param {string | null | undefined} expected
 * @returns {boolean}
 */
// @ts-ignore -- types in JSDoc above; shared verbatim with the JS edition
function tokenMatches(provided, expected) {
  if (!provided || !expected) return false;
  let diff = provided.length ^ expected.length;
  const len = Math.max(provided.length, expected.length);
  for (let i = 0; i < len; i++) {
    diff |= (provided.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return diff === 0;
}
// END SHARED-PROBE-CORE

function readTextSafe(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return null;
  }
}

function checkWritable(dirPath: string): boolean {
  const probeFile = `${dirPath}/.probe_${process.pid}_${Date.now()}`;
  try {
    fs.writeFileSync(probeFile, "ok");
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

function inspectCgroup() {
  // cgroup v2 (/sys/fs/cgroup/memory.max & cpu.max) with cgroup v1 fallback
  const memMaxRaw =
    readTextSafe("/sys/fs/cgroup/memory.max") ??
    readTextSafe("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  const memCurRaw =
    readTextSafe("/sys/fs/cgroup/memory.current") ??
    readTextSafe("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  const cpuMaxRaw = readTextSafe("/sys/fs/cgroup/cpu.max");

  const memLimitMB = parseMemLimitMB(memMaxRaw);

  let memCurrentMB: number | null = null;
  if (memCurRaw && Number.isFinite(Number(memCurRaw))) {
    memCurrentMB = Math.round((Number(memCurRaw) / 1048576) * 10) / 10;
  }

  const cpuQuotaCores = parseCpuQuotaCores(
    cpuMaxRaw,
    readTextSafe("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"),
    readTextSafe("/sys/fs/cgroup/cpu/cpu.cfs_period_us")
  );

  return {
    mem_limit_mb: memLimitMB,
    mem_current_mb: memCurrentMB,
    cpu_quota_cores: cpuQuotaCores,
    raw_memory_max: memMaxRaw,
    raw_cpu_max: cpuMaxRaw,
  };
}

function buildProbePayload() {
  const cpus = os.cpus() || [];
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  const gid = typeof process.getgid === "function" ? process.getgid() : null;
  const mem = process.memoryUsage();
  const envKeys = Object.keys(process.env);

  return {
    status: "ok",
    service: "free-tier-probe",
    edition: "prisma-compute-bun",
    uptime_sec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    runtime: {
      engine: "bun",
      bun_version: typeof Bun !== "undefined" ? Bun.version : null,
      node_compat: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      uid,
      gid,
      non_root: uid !== null ? uid !== 0 : null,
    },
    cgroup: inspectCgroup(),
    host: {
      hostname: os.hostname(),
      cpu_model: cpus[0]?.model?.trim() || "unknown",
      logical_cpus: cpus.length,
      os_total_mem_mb: Math.round(os.totalmem() / 1048576),
      os_free_mem_mb: Math.round(os.freemem() / 1048576),
      rss_mb: Math.round((mem.rss / 1048576) * 10) / 10,
      heap_used_mb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
    },
    filesystem: {
      cwd: process.cwd(),
      cwd_writable: checkWritable(process.cwd()),
      tmp_writable: checkWritable("/tmp"),
    },
    platform_hints: {
      is_kubernetes: Boolean(process.env.KUBERNETES_SERVICE_HOST),
      prisma_region: process.env.PRISMA_REGION || null,
      aws_region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || null,
      fly_region: process.env.FLY_REGION || null,
      env_key_count: envKeys.length,
    },
  };
}

async function runEgressProbe() {
  const dnsStart = performance.now();
  let dnsResolvedIP: string | null = null;
  let dnsError: string | null = null;
  try {
    const res = await dns.lookup("1.1.1.1");
    dnsResolvedIP = res.address;
  } catch (err: any) {
    dnsError = err?.message || String(err);
  }
  const dnsMs = Math.round(performance.now() - dnsStart);

  const httpsStart = performance.now();
  let egressIP: string | null = null;
  let egressColo: string | null = null;
  let egressLoc: string | null = null;
  let httpsStatus = 0;
  let httpsOk = false;
  let httpsError: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch("https://1.1.1.1/cdn-cgi/trace", {
      signal: controller.signal,
      headers: {
        "User-Agent": EGRESS_USER_AGENT,
      },
    });
    clearTimeout(timer);
    httpsStatus = resp.status;
    httpsOk = resp.ok;
    const text = await resp.text();
    for (const line of text.split("\n")) {
      const [k, v] = line.split("=");
      if (k === "ip") egressIP = v?.trim() || null;
      if (k === "colo") egressColo = v?.trim() || null;
      if (k === "loc") egressLoc = v?.trim() || null;
    }
  } catch (err: any) {
    httpsError = err?.message || String(err);
  }
  const httpsMs = Math.round(performance.now() - httpsStart);

  return {
    status: httpsOk ? "ok" : "degraded",
    dns: { ok: !dnsError, latency_ms: dnsMs, resolved: dnsResolvedIP, error: dnsError },
    https_egress: {
      ok: httpsOk,
      status_code: httpsStatus,
      latency_ms: httpsMs,
      egress_ip: egressIP,
      datacenter_colo: egressColo,
      country_loc: egressLoc,
      error: httpsError,
    },
    checked_at: new Date().toISOString(),
  };
}

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>free-tier-probe</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;max-width:760px;margin:6vh auto;padding:0 20px;color:#e2e8f0;background:#0f172a;line-height:1.5}
  h1{color:#38bdf8;margin-bottom:4px}
  code,pre{background:#1e293b;color:#a7f3d0;padding:2px 6px;border-radius:6px;font-family:ui-monospace,monospace;font-size:13px}
  pre{padding:14px;overflow-x:auto;border:1px solid #334155}
  .bar{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
  button,a.btn{background:#2563eb;color:#fff;border:none;padding:7px 14px;border-radius:6px;cursor:pointer;font-size:13px;font-weight:600;text-decoration:none}
  button:hover,a.btn:hover{background:#1d4ed8}
</style>
</head>
<body>
<h1>free-tier-probe: OK</h1>
<p>Minimal verification &amp; hardware quota inspector for cloud free tiers (Prisma Compute / Bun edition).</p>
<p>Served from: <code id="host">?</code> · Client time: <code id="time">?</code></p>
<div class="bar">
  <button onclick="loadEndpoint('/probe')">Inspect Cgroup &amp; Runtime (/probe)</button>
  <button onclick="loadEndpoint('/egress')">Test Outbound Network (/egress)</button>
  <a class="btn" href="/health" target="_blank">/health</a>
</div>
<pre id="output">Loading /probe...</pre>
<script>
document.getElementById('host').textContent = window.location.host;
document.getElementById('time').textContent = new Date().toISOString();
async function loadEndpoint(path) {
  const out = document.getElementById('output');
  out.textContent = 'Fetching ' + path + '...';
  try {
    const res = await fetch(path);
    const data = await res.json();
    out.textContent = JSON.stringify(data, null, 2);
  } catch (e) {
    out.textContent = 'Error: ' + e.message;
  }
}
loadEndpoint('/probe');
</script>
</body>
</html>`;

const PROBE_TOKEN = process.env.PROBE_TOKEN || null;

function isAuthorized(req: Request, url: URL): boolean {
  if (!PROBE_TOKEN) return false;
  return tokenMatches(req.headers.get("x-probe-token") || url.searchParams.get("token"), PROBE_TOKEN);
}

function unauthorized(): Response {
  return Response.json(
    { error: "unauthorized: set x-probe-token header or ?token=" },
    { status: 401, headers: { "cache-control": "no-store" } }
  );
}

// Without PROBE_TOKEN configured, /probe stays up for smoke checks but
// host-identifying fields are redacted.
function redactProbe(payload: ReturnType<typeof buildProbePayload>) {
  payload.runtime.pid = null as unknown as number;
  payload.runtime.uid = null;
  payload.runtime.gid = null;
  payload.host.hostname = null as unknown as string;
  payload.host.cpu_model = null as unknown as string;
  payload.filesystem.cwd = null as unknown as string;
  return { ...payload, redacted: true };
}

Bun.serve({
  port: service.port(),
  hostname: "0.0.0.0",
  fetch: async (req: Request) => {
    const url = new URL(req.url);
    if (url.pathname === "/health") {
      return new Response("ok\n", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === "/probe" || url.pathname === "/api/info") {
      if (PROBE_TOKEN && !isAuthorized(req, url)) return unauthorized();
      const payload = buildProbePayload();
      return Response.json(PROBE_TOKEN ? payload : redactProbe(payload), {
        headers: { "cache-control": "no-store" },
      });
    }
    if (url.pathname === "/egress") {
      if (PROBE_TOKEN && !isAuthorized(req, url)) return unauthorized();
      const result = await runEgressProbe();
      return Response.json(result, {
        headers: { "cache-control": "no-store" },
      });
    }
    return new Response(HTML, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});
