# free-tier-probe (Infrlo edition)

Minimal zero-dependency Node.js app to verify an Infrlo (or generic Node PaaS) free-tier deployment actually runs, inspect real cgroup RAM/CPU limits, test outbound HTTPS egress, and exercise monthly bandwidth quotas.

- **`GET /`** — `free-tier-probe: OK` endpoint index
- **`GET /probe` (or `/api/info`)** — JSON payload reporting cgroup v2/v1 `mem_limit_mb`, `cpu_quota_cores`, `uid`/`gid` (`non_root`), filesystem writability (`cwd_writable`, `tmp_writable`), and `uptime_sec`
- **`GET /egress`** — Outbound DNS + HTTPS connectivity check returning latency, egress IP, and datacenter colo/country
- **`GET /big?mb=1024`** — Streams `N` MiB of incompressible random bytes with a `Content-Length` header to measure delivered bandwidth (max `1024` MiB with `PROBE_TOKEN`, `16` MiB without)
- **`GET /health`** — `ok`

Run locally: `PORT=3000 npm start`.
Deploy on Infrlo from this directory, or from the `infrlo` branch of `wxm0394/free-tier-probe` (automatically synced from `main:infrlo/`).

Set `PROBE_TOKEN` in the deployment environment and present it via the
`x-probe-token` header or `?token=`; with it set, `/probe`, `/egress`, and
`/big` require it (`401` otherwise), and without it `/probe` redacts
host-identifying fields. Temporary self-test tool — take it down when done.
