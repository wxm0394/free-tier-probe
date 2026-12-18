// Fails if the SHARED-PROBE-CORE block drifts between the Bun and Node editions.
import fs from "node:fs";
function block(path) {
  const s = fs.readFileSync(path, "utf8");
  const m = s.match(/\/\/ BEGIN SHARED-PROBE-CORE[\s\S]*?\/\/ END SHARED-PROBE-CORE/);
  if (!m) { console.error(`no SHARED-PROBE-CORE block in ${path}`); process.exit(1); }
  return m[0];
}
const a = block("src/server.ts");
const b = block("infrlo/server.js");
if (a !== b) {
  console.error("SHARED-PROBE-CORE drift between src/server.ts and infrlo/server.js — edit both copies identically.");
  process.exit(1);
}
console.log("SHARED-PROBE-CORE in sync");
