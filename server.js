const http = require("http");
const https = require("https");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const dns = require("dns");
const { once } = require("events");

// 1 MiB of random bytes, reused for every chunk (incompressible, cheap).
const CHUNK = crypto.randomBytes(1024 * 1024);
const MAX_MB = 1024; // with PROBE_TOKEN; unauthenticated cap below
const MAX_MB_NO_TOKEN = 16;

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

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return null;
  }
}

function checkWritable(dirPath) {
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
  const memMaxRaw =
    readTextSafe("/sys/fs/cgroup/memory.max") ??
    readTextSafe("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  const memCurRaw =
    readTextSafe("/sys/fs/cgroup/memory.current") ??
    readTextSafe("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  const cpuMaxRaw = readTextSafe("/sys/fs/cgroup/cpu.max");

  const memLimitMB = parseMemLimitMB(memMaxRaw);

  let memCurrentMB = null;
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

  return {
    status: "ok",
    service: "free-tier-probe",
    edition: "infrlo-node",
    uptime_sec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    runtime: {
      engine: "node",
      node_version: process.version,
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
      cpu_model: (cpus[0] && cpus[0].model && cpus[0].model.trim()) || "unknown",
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
    bandwidth_probe: {
      endpoint: "/big?mb=1024",
      max_mb: MAX_MB,
    },
  };
}

function runEgressProbe() {
  return new Promise((resolve) => {
    const dnsStart = Date.now();
    dns.lookup("1.1.1.1", (dnsErr, address) => {
      const dnsMs = Date.now() - dnsStart;
      const httpsStart = Date.now();
      const req = https.get(
        "https://1.1.1.1/cdn-cgi/trace",
        {
          timeout: 4500,
          headers: {
            "User-Agent": EGRESS_USER_AGENT,
          },
        },
        (resp) => {
          let body = "";
          resp.on("data", (c) => (body += c));
          resp.on("end", () => {
            const httpsMs = Date.now() - httpsStart;
            let egressIP = null;
            let egressColo = null;
            let egressLoc = null;
            for (const line of body.split("\n")) {
              const [k, v] = line.split("=");
              if (k === "ip") egressIP = (v && v.trim()) || null;
              if (k === "colo") egressColo = (v && v.trim()) || null;
              if (k === "loc") egressLoc = (v && v.trim()) || null;
            }
            const ok = resp.statusCode >= 200 && resp.statusCode < 400;
            resolve({
              status: ok ? "ok" : "degraded",
              dns: {
                ok: !dnsErr,
                latency_ms: dnsMs,
                resolved: address || null,
                error: dnsErr ? dnsErr.message : null,
              },
              https_egress: {
                ok,
                status_code: resp.statusCode || 0,
                latency_ms: httpsMs,
                egress_ip: egressIP,
                datacenter_colo: egressColo,
                country_loc: egressLoc,
                error: null,
              },
              checked_at: new Date().toISOString(),
            });
          });
        }
      );
      req.on("timeout", () => {
        req.destroy(new Error("HTTPS egress probe timed out (4500ms)"));
      });
      req.on("error", (err) => {
        resolve({
          status: "degraded",
          dns: {
            ok: !dnsErr,
            latency_ms: dnsMs,
            resolved: address || null,
            error: dnsErr ? dnsErr.message : null,
          },
          https_egress: {
            ok: false,
            status_code: 0,
            latency_ms: Date.now() - httpsStart,
            egress_ip: null,
            datacenter_colo: null,
            country_loc: null,
            error: err.message,
          },
          checked_at: new Date().toISOString(),
        });
      });
    });
  });
}

const PROBE_TOKEN = process.env.PROBE_TOKEN || null;

function isAuthorized(req, url) {
  if (!PROBE_TOKEN) return false;
  return tokenMatches(req.headers["x-probe-token"] || url.searchParams.get("token"), PROBE_TOKEN);
}

function sendUnauthorized(res) {
  res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: "unauthorized: set x-probe-token header or ?token=" }) + "\n");
}

// Without PROBE_TOKEN configured, /probe stays up for smoke checks but
// host-identifying fields are redacted.
function redactProbe(payload) {
  payload.runtime.pid = null;
  payload.runtime.uid = null;
  payload.runtime.gid = null;
  payload.host.hostname = null;
  payload.host.cpu_model = null;
  payload.filesystem.cwd = null;
  payload.redacted = true;
  return payload;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(
      "free-tier-probe: OK\n" +
        "/probe         inspect real cgroup RAM/CPU quota, UID, writable FS & uptime\n" +
        "/egress        test outbound DNS & HTTPS connectivity + egress IP/colo\n" +
        "/big?mb=1024   streams N MiB of random bytes (max 1024 with PROBE_TOKEN, 16 without)\n" +
        "/health        ok\n"
    );
    return;
  }
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("ok\n");
    return;
  }
  if (url.pathname === "/probe" || url.pathname === "/api/info") {
    if (PROBE_TOKEN && !isAuthorized(req, url)) return sendUnauthorized(res);
    const payload = buildProbePayload();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(PROBE_TOKEN ? payload : redactProbe(payload), null, 2) + "\n");
    return;
  }
  if (url.pathname === "/egress") {
    if (PROBE_TOKEN && !isAuthorized(req, url)) return sendUnauthorized(res);
    const egress = await runEgressProbe();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(egress, null, 2) + "\n");
    return;
  }
  if (url.pathname === "/big") {
    if (PROBE_TOKEN && !isAuthorized(req, url)) return sendUnauthorized(res);
    const cap = PROBE_TOKEN ? MAX_MB : MAX_MB_NO_TOKEN;
    let mb = parseInt(url.searchParams.get("mb") || String(cap), 10);
    if (!Number.isFinite(mb) || mb < 1) mb = cap;
    if (mb > cap) mb = cap;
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
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found\n");
});

if (require.main === module) {
  const port = parseInt(process.env.PORT || "3000", 10);
  server.listen(port, "0.0.0.0", () => {
    console.log(`free-tier-probe listening on ${port}`);
  });
}

module.exports = { server, parseMemLimitMB, parseCpuQuotaCores, tokenMatches, buildProbePayload, redactProbe };
