# free-tier-probe (Orkestr / Non-Root Docker edition)

Minimal static container probe used to verify free container hosting tiers (such as Orkestr) that enforce non-root container execution.

- `index.html` — static probe page that prints the host, client timestamp, response latency, and browser connection telemetry.
- `Dockerfile` — based on `nginxinc/nginx-unprivileged:alpine` serving on port `8080` as non-root UID `101` (avoids `nginx:alpine` root `chown` failures on Orkestr).

Deploy it from the `orkestr` branch (auto-synced from `main:nginx/`), open the URL, and verify `free-tier-probe: OK`.
