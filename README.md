# free-tier-probe (Infrlo edition)

Minimal Node app (zero dependencies) to verify an Infrlo free-tier deployment
actually runs, and to exercise its monthly bandwidth quota.

- `GET /` — `free-tier-probe: OK`
- `GET /health` — `ok`
- `GET /big?mb=1024` — streams N MiB (default 1024, max 5120) of random bytes
  with a `Content-Length` header, so a client can measure delivered traffic.

Run: `PORT=3000 npm start`. Deploy on Infrlo from this directory (or from the
`infrlo` branch of wxm0394/free-tier-probe, where the same files live at root).
