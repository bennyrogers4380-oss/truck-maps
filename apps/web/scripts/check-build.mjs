// Post-build release check for apps/web/dist (SPEC safety rules 2 and 6). Exits non-zero on any hit.
// 1. No test fixture data: no "TEST FIXTURE" label, no `"fixture": true` / `fixture:!0` records, no fixtures/ files.
// 2. No "safe"/"legal" style claims in shipped text (QA's list in tests/safety/build-scan.test.ts).
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(fileURLToPath(new URL('..', import.meta.url)), process.argv[2] ?? 'dist');
if (!existsSync(dist)) {
  console.error(`check-build: ${dist} does not exist; run the build first.`);
  process.exit(1);
}
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const files = walk(dist);
const TEXT = /\.(js|mjs|css|html|json|geojson|txt|webmanifest|svg)$/i;
const FIXTURE = [/TEST FIXTURE/i, /"fixture"\s*:\s*true/, /\bfixture\s*:\s*(true|!0)\b/];
const BANNED = /\b(safe|safely|safer|legal|legally|compliant|cleared|approved for your)\b/gi;
const ALLOW = [
  /not (certified|a guarantee)[^.]{0,80}\b(safe|legal)/i, /\bsafe-area-inset\b/i, /\bisSafeInteger\b/i,
  // Library developer messages (thrown errors / console warnings), never shown as route wording:
  /Tile zoom level exceeds max safe number limit/, // pmtiles
  /WebWorker pool can only be cleared when all map instances/, // maplibre-gl
  /This is generally NOT safe\. Learn more at https:\/\/bit\.ly\/wb-precache/, // workbox
];

const problems = [];
for (const f of files) {
  const rel = relative(dist, f).replace(/\\/g, '/');
  if (/(^|\/)fixtures?\//i.test(rel)) problems.push(`fixture file in build: ${rel}`);
  if (/nhvr/i.test(rel) || /\.gpkg$/i.test(rel)) problems.push(`NHVR/GeoPackage file in build: ${rel}`);
  if (!TEXT.test(f)) continue;
  const s = readFileSync(f, 'utf8');
  for (const re of FIXTURE) if (re.test(s)) problems.push(`fixture marker ${re} in ${rel}`);
  for (const m of s.matchAll(BANNED)) {
    const ctx = s.slice(Math.max(0, m.index - 60), m.index + 60);
    if (!ALLOW.some((a) => a.test(ctx))) problems.push(`banned word "${m[0]}" in ${rel}: ...${ctx.replace(/\s+/g, ' ')}...`);
  }
}
if (problems.length) {
  console.error('check-build FAILED (SPEC safety rules 2/6):\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`check-build: OK (${files.length} files, no fixtures, no banned wording)`);
