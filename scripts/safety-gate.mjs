// Release-gate rule (QA): a skipped safety test counts as a FAIL.
// Usage: node scripts/safety-gate.mjs <vitest json report>
// Fails on any failed test anywhere, and on any skipped/todo test under tests/safety.
// One stated exception: the "production build" scan in build-scan.test.ts may skip only while the repo has
// no front end yet (no apps/web/package.json). Once the web app exists, CI builds it and sets BUILD_DIR, and a
// skip there fails too.
import { existsSync, readFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const report = JSON.parse(readFileSync(process.argv[2] ?? 'vitest-results.json', 'utf8'));
const hasWeb = existsSync(resolve(ROOT, 'apps/web/package.json'));

const problems = [];
let safety = 0;
for (const file of report.testResults ?? []) {
  const rel = relative(ROOT, file.name).split(sep).join('/');
  const isSafety = rel.startsWith('tests/safety/');
  if (file.status === 'failed' && !(file.assertionResults ?? []).length) problems.push(`${rel}: file failed (${file.message ?? 'no message'})`);
  for (const t of file.assertionResults ?? []) {
    const name = [...(t.ancestorTitles ?? []), t.title].join(' > ');
    if (isSafety) safety++;
    if (t.status === 'failed') problems.push(`FAILED  ${rel}: ${name}`);
    else if (isSafety && t.status !== 'passed') {
      const allowed = !hasWeb && rel === 'tests/safety/build-scan.test.ts' && t.ancestorTitles?.[0] === 'production build';
      if (allowed) console.log(`warning: skipped (no apps/web yet) ${rel}: ${name}`);
      else problems.push(`SKIPPED = FAIL  ${rel}: ${name}`);
    }
  }
}
if (safety === 0) problems.push('no tests/safety results found in the report');

if (problems.length) {
  console.error(`Safety gate FAILED (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Safety gate passed: ${safety} safety tests, none failed, no disallowed skips.`);
