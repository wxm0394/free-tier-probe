#!/bin/sh
# Uppcoder Express startup override: serve the prebuilt Vite dist via server.js.
# (The component's template index.js would otherwise shadow the app.)
export PORT=${APP_PORT:-8000}
exec node server.js
