# free-tier-probe (Prisma Compute)

Minimal test app to verify the Prisma free tier actually runs something.
Same probe as the nginx version in `free-tier-probe/`, repackaged as a
Prisma Composer app because Compute runs Bun services, not Docker images.

Deploy it, open the URL, and if you see "free-tier-probe: OK", the tier works.

## Files

- `src/server.ts` — Bun server, reads its port from `service.port()`.
- `src/service.ts` — Composer service declaration (`web`).
- `module.ts` — app root, provisions the service.
- `prisma.config.ts` — Composer entry; region is picked in the Console at
  project creation (or via `PRISMA_REGION` for CLI deploys).

## Local check

```bash
npm install
npm run build
npx prisma dev   # prints the local URL; no account needed
curl "$(npx prisma dev url free-tier-probe.web)"
```

## Deploy

```bash
npm run build
npx prisma deploy   # needs `npx prisma auth login` once, or PRISMA_SERVICE_TOKEN
```

Or connect this repo in the Prisma Console and let pushes deploy it.
