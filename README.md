# free-tier-probe

Multi-platform minimal verification probe and real hardware/quota inspector for cloud & PaaS free tiers (`Prisma Compute`, `Infrlo`, `Orkestr`, and generic Docker / Node / Bun hosts).

Deploy the matching edition or branch, open the URL, and inspect real cgroup limits, non-root runtime constraints, outbound egress connectivity, and bandwidth quotas.

## Editions & Automated Platform Branches

| Edition / Target | Path on `main` | Dedicated Root Branch | Runtime & Port | Key Endpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Prisma Compute (Prisma Cloud)** | `./` (`src/server.ts`, `module.ts`, `prisma.config.ts`) | `main` | Bun (`service.port()`) | `/`, `/probe`, `/egress`, `/health` |
| **Infrlo / Zero-Dep Node.js** | `./infrlo/` (`server.js`, `package.json`) | `infrlo` (auto-synced) | Node.js (`PORT=3000`) | `/`, `/probe`, `/egress`, `/big?mb=1024`, `/health` |
| **Orkestr / Non-Root Docker** | `./nginx/` (`Dockerfile`, `index.html`) | `orkestr` (auto-synced) | `nginxinc/nginx-unprivileged:alpine` (`8080`) | `/` |

> **Auto-Sync Workflow (`.github/workflows/sync-branches.yml`)**: Any push to `main` touching `infrlo/**` or `nginx/**` automatically runs `git subtree split` and updates the root of the `infrlo` and `orkestr` branches.

## Verification Endpoints (`Prisma Compute` & `Infrlo` Editions)

- **`GET /`** — Interactive dashboard (`Prisma Compute`) or plain-text summary (`Infrlo`) confirming `free-tier-probe: OK`.
- **`GET /probe` (or `GET /api/info`)** — JSON inspection of real container constraints:
  - **Cgroup v2 / v1 Limits**: Real memory cap (`/sys/fs/cgroup/memory.max`), current memory usage, and CPU quota cores (`/sys/fs/cgroup/cpu.max`).
  - **Runtime & Permissions**: Engine version, `uid`/`gid` (`non_root` check), `/tmp` and working directory write permissions, and `uptime_sec` (for testing Scale-to-Zero sleep thresholds).
- **`GET /egress`** — Outbound network self-test measuring DNS lookup latency (`dns.latency_ms`), outbound HTTPS reachability (`1.1.1.1/cdn-cgi/trace`), egress public IP, and datacenter (`datacenter_colo` / `country_loc`).
- **`GET /big?mb=1024`** (`Infrlo` edition) — Streams `N` MiB (default `1024`, max `5120`) of incompressible random bytes with backpressure handling to benchmark real monthly bandwidth quotas.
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
