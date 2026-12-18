import { test } from "node:test";
import assert from "node:assert";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseMemLimitMB, parseCpuQuotaCores, tokenMatches, buildProbePayload, redactProbe } =
  require("../infrlo/server.js");

test("cgroup memory parsing", () => {
  assert.equal(parseMemLimitMB("max"), "max");
  assert.equal(parseMemLimitMB(null), null);
  assert.equal(parseMemLimitMB(String(512 * 1048576)), 512);
  assert.equal(parseMemLimitMB("9223372036854771712"), "max"); // v1 unconstrained
});

test("cgroup cpu parsing", () => {
  assert.equal(parseCpuQuotaCores("max 100000", null, null), "max");
  assert.equal(parseCpuQuotaCores("50000 100000", null, null), 0.5);
  assert.equal(parseCpuQuotaCores(null, "-1", "100000"), "max");
  assert.equal(parseCpuQuotaCores(null, "200000", "100000"), 2);
  assert.equal(parseCpuQuotaCores(null, null, null), null);
});

test("token matching", () => {
  assert.equal(tokenMatches("abc", "abc"), true);
  assert.equal(tokenMatches("abd", "abc"), false);
  assert.equal(tokenMatches("abcd", "abc"), false);
  assert.equal(tokenMatches(null, "abc"), false);
  assert.equal(tokenMatches("abc", null), false);
});

test("probe payload redaction", () => {
  const p = redactProbe(buildProbePayload());
  assert.equal(p.redacted, true);
  assert.equal(p.host.hostname, null);
  assert.equal(p.runtime.pid, null);
  assert.equal(p.filesystem.cwd, null);
  assert.ok("cgroup" in p && "mem_limit_mb" in p.cgroup);
});

async function withServer(env, fn) {
  const port = 18787 + Math.floor(Math.random() * 500);
  const child = spawn("node", ["infrlo/server.js"], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    await fn(`http://127.0.0.1:${port}`);
  } finally { child.kill(); }
}

test("no PROBE_TOKEN: /probe redacted, /big capped at 16 MiB", async () => {
  await withServer({}, async (base) => {
    const probe = await (await fetch(`${base}/probe`)).json();
    assert.equal(probe.redacted, true);
    assert.equal(probe.host.hostname, null);
    const big = await fetch(`${base}/big?mb=1024`);
    assert.equal(big.headers.get("content-length"), String(16 * 1048576));
    await big.arrayBuffer();
  });
});

test("PROBE_TOKEN set: 401 without, full access with", async () => {
  await withServer({ PROBE_TOKEN: "test-secret" }, async (base) => {
    assert.equal((await fetch(`${base}/probe`)).status, 401);
    assert.equal((await fetch(`${base}/big?mb=1`)).status, 401);
    assert.equal((await fetch(`${base}/egress`)).status, 401);
    const probe = await (await fetch(`${base}/probe`, { headers: { "x-probe-token": "test-secret" } })).json();
    assert.notEqual(probe.host.hostname, null);
    const big = await fetch(`${base}/big?mb=1&token=test-secret`);
    assert.equal(big.headers.get("content-length"), String(1048576));
    await big.arrayBuffer();
  });
});
