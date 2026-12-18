# free-tier-probe

Multi-platform minimal verification probe and real hardware/quota inspector for cloud & PaaS free tiers (`Prisma Compute`, `Infrlo`, `Orkestr`, and generic Docker / Node / Bun hosts).

Deploy the matching edition or branch, open the URL, and inspect real cgroup limits, non-root runtime constraints, outbound egress connectivity, and bandwidth quotas.

## Editions & Automated Platform Branches

| Edition / Target | Path on `main` | Dedicated Root Branch | Runtime & Port | Key Endpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Prisma Compute (Prisma Cloud)** | `./` (`src/server.ts`, `module.ts`, `prisma.config.ts`) | `main` | Bun (`service.port()`) | `/`, `/probe`, `/egress`, `/health` |
| **Infrlo / Zero-Dep Node.js** | `./infrlo/` (`server.js`, `package.json`) | `infrlo` (auto-synced) | Node.js (`PORT=3000`) | `/`, `/probe`, `/egress`, `/big?mb=1024` (token-gated, see below), `/health` |
| **Orkestr / Non-Root Docker** | `./nginx/` (`Dockerfile`, `index.html`) | `orkestr` (auto-synced) | `nginxinc/nginx-unprivileged:alpine` (`8080`) | `/` |

> **Auto-Sync Workflow (`.github/workflows/sync-branches.yml`)**: Any push to `main` touching `infrlo/**` or `nginx/**` automatically runs `git subtree split` and updates the root of the `infrlo` and `orkestr` branches.

## Verification Endpoints (`Prisma Compute` & `Infrlo` Editions)

- **`GET /`** — Interactive dashboard (`Prisma Compute`) or plain-text summary (`Infrlo`) confirming `free-tier-probe: OK`.
- **`GET /probe` (or `GET /api/info`)** — JSON inspection of real container constraints:
  - **Cgroup v2 / v1 Limits**: Real memory cap (`/sys/fs/cgroup/memory.max`), current memory usage, and CPU quota cores (`/sys/fs/cgroup/cpu.max`).
  - **Runtime & Permissions**: Engine version, `uid`/`gid` (`non_root` check), `/tmp` and working directory write permissions, and `uptime_sec` (for testing Scale-to-Zero sleep thresholds).
- **`GET /egress`** — Outbound network self-test measuring DNS lookup latency (`dns.latency_ms`), outbound HTTPS reachability (`1.1.1.1/cdn-cgi/trace`), egress public IP, and datacenter (`datacenter_colo` / `country_loc`).
- **`GET /big?mb=1024`** (`Infrlo` edition) — Streams `N` MiB of incompressible random bytes with backpressure handling to benchmark real monthly bandwidth quotas. Max `1024` MiB with `PROBE_TOKEN` set and presented, `16` MiB otherwise.
- **`GET /health`** — Lightweight `ok` health check.

## Prisma Compute Local Check & Deploy

```bash
npm install
npm run build
npx prisma dev   # prints the local URL; no account needed
curl "$(npx prisma dev url free-tier-probe.web)/probe"
```

```bash
npm run build
npx prisma deploy   # needs `npx prisma auth login` once, or PRISMA_SERVICE_TOKEN
```

## Access control (`PROBE_TOKEN`)

Set the `PROBE_TOKEN` environment variable on the deployment and present it as
an `x-probe-token` header or `?token=` query parameter. With it set,
`/probe`, `/egress`, and `/big` return `401` without the token. Without it,
`/probe` redacts host-identifying fields (hostname, pid, uid/gid, CPU model,
cwd) and `/big` is capped at 16 MiB, so a public URL cannot be used to burn
the free bandwidth quota. This is a temporary self-test tool: take the
deployment down when you are done measuring.

## Tests

```bash
npm test            # cgroup parsing, token check, /probe redaction, /big caps
npm run check-sync  # SHARED-PROBE-CORE block identical in both editions
```

The Bun and Node editions share their core logic as a verbatim
`SHARED-PROBE-CORE` block (the Infrlo edition must stay a zero-dependency
single file for subtree-split deploys); edit both copies and let
`check-sync` catch drift.
