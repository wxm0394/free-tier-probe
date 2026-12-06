const http = require("http");
const https = require("https");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const dns = require("dns");
const { once } = require("events");

// 1 MiB of random bytes, reused for every chunk (incompressible, cheap).
const CHUNK = crypto.randomBytes(1024 * 1024);
const MAX_MB = 5120;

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

  let memLimitMB = null;
  if (memMaxRaw) {
    if (memMaxRaw === "max") {
      memLimitMB = "max";
    } else {
      const bytes = Number(memMaxRaw);
      memLimitMB =
        Number.isFinite(bytes) && bytes > 0 && bytes < 1099511627776
          ? Math.round((bytes / 1048576) * 10) / 10
          : "max";
    }
  }

  let memCurrentMB = null;
  if (memCurRaw && Number.isFinite(Number(memCurRaw))) {
    memCurrentMB = Math.round((Number(memCurRaw) / 1048576) * 10) / 10;
  }

  let cpuQuotaCores = null;
  if (cpuMaxRaw) {
    const [quotaStr, periodStr] = cpuMaxRaw.split(/\s+/);
    if (quotaStr === "max") {
      cpuQuotaCores = "max";
    } else {
      const quota = Number(quotaStr);
      const period = Number(periodStr) || 100000;
      if (Number.isFinite(quota) && quota > 0) {
        cpuQuotaCores = Math.round((quota / period) * 100) / 100;
      }
    }
  } else {
    const v1Quota = Number(readTextSafe("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"));
    const v1Period = Number(readTextSafe("/sys/fs/cgroup/cpu/cpu.cfs_period_us")) || 100000;
    if (Number.isFinite(v1Quota)) {
      cpuQuotaCores = v1Quota < 0 ? "max" : Math.round((v1Quota / v1Period) * 100) / 100;
    }
  }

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
            "User-Agent":
              "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)",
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(
      "free-tier-probe: OK\n" +
        "/probe         inspect real cgroup RAM/CPU quota, UID, writable FS & uptime\n" +
        "/egress        test outbound DNS & HTTPS connectivity + egress IP/colo\n" +
        "/big?mb=1024   streams N MiB (max 5120) of random bytes\n" +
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
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(buildProbePayload(), null, 2) + "\n");
    return;
  }
  if (url.pathname === "/egress") {
    const egress = await runEgressProbe();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(egress, null, 2) + "\n");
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
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found\n");
});

const port = parseInt(process.env.PORT || "3000", 10);
server.listen(port, "0.0.0.0", () => {
  console.log(`free-tier-probe listening on ${port}`);
});
