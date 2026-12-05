# free-tier-probe

A minimal test app used to verify free hosting tiers actually run something.

- `index.html` — static page that prints the host it was served from.
- `Dockerfile` — `nginx:alpine` serving that page on port 80.

Deploy it on a free tier, open the URL, and if you see "free-tier-probe: OK",
the tier works.
