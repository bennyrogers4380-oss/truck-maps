// Static release checks on the production build output (R2-01, R6-01) and the repo (R6-03, R6-04).
// CI: run after the front-end build with BUILD_DIR=apps/web/dist (or wherever PLAN puts it).
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = resolve(__dirname, '../..');
const BUILD = process.env.BUILD_DIR ? resolve(ROOT, process.env.BUILD_DIR) : '';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const TEXT = /\.(js|mjs|css|html|json|geojson|txt|webmanifest|svg|map)$/i;
// Whole-word user-facing claims. Allowlist: the disclaimer sentence that says the app is NOT certified/legal advice.
const BANNED = /\b(safe|safely|safer|legal|legally|compliant|cleared|approved for your)\b/gi;
const ALLOW = [/not (certified|a guarantee)[^.]{0,80}\b(safe|legal)/i, /\bsafe-area-inset\b/i, /\bisSafeInteger\b/i];

describe.skipIf(!BUILD)('production build', () => {
  const files = BUILD && existsSync(BUILD) ? walk(BUILD) : [];
  it('build dir exists and is not empty', () => expect(files.length).toBeGreaterThan(0));

  it('N-07 no "approved/authorised route" claims in shipped text (NHVR: network copies are guidance only)', () => {
    const CLAIM = /\b(approved|authori[sz]ed|permitted)\s+(route|trip|journey)\b|\broute\s+(is\s+)?(approved|authori[sz]ed|permitted)\b|\b(nhvr|council)[- ]approved\b/gi;
    const hits: string[] = [];
    for (const f of files.filter(f => TEXT.test(f) && !f.endsWith('.map'))) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(CLAIM)) hits.push(`${relative(BUILD, f)}: …${s.slice(Math.max(0, m.index! - 60), m.index! + 60).replace(/\s+/g, ' ')}…`);
    }
    expect(hits).toEqual([]);
  });

  it('R6-01 no test fixtures in the build', () => {
    const hits = files.filter(f => /fixtures?[\\/]/i.test(relative(BUILD, f))
      || (TEXT.test(f) && /TEST FIXTURE|"fixture"\s*:\s*true/.test(readFileSync(f, 'utf8'))));
    expect(hits.map(f => relative(BUILD, f))).toEqual([]);
  });

  it('R6-04 no NHVR data in the build', () => {
    const hits = files.filter(f => /nhvr/i.test(relative(BUILD, f)) || /\.gpkg$/i.test(f));
    expect(hits.map(f => relative(BUILD, f))).toEqual([]);
  });

  it('R2-01 no "safe"/"legal" style claims in shipped text (excluding minified library code is NOT allowed: review hits)', () => {
    const hits: string[] = [];
    for (const f of files.filter(f => TEXT.test(f) && !f.endsWith('.map'))) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(BANNED)) {
        const ctx = s.slice(Math.max(0, m.index! - 60), m.index! + 60);
        if (!ALLOW.some(a => a.test(ctx))) hits.push(`${relative(BUILD, f)}: …${ctx.replace(/\s+/g, ' ')}…`);
      }
    }
    // Library code may contain these words in identifiers; QA reviews any hit and extends ALLOW with a reason.
    expect(hits).toEqual([]);
  });
});

describe('repo', () => {
  it('R6-03 every fixture file is labelled TEST FIXTURE', () => {
    const dirs = [join(ROOT, 'tests', 'fixtures'), join(ROOT, 'tests', 'routes', 'fixtures')].filter(existsSync);
    const unlabelled = dirs.flatMap(walk).filter(f => !readFileSync(f, 'utf8').includes('TEST FIXTURE'));
    expect(unlabelled.map(f => relative(ROOT, f))).toEqual([]);
  });

  it('R6-04 no NHVR or unlicensed data tracked in git', () => {
    let tracked = '';
    try { tracked = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' }); } catch { return; }
    const bad = tracked.split('\n').filter(p => /nhvr/i.test(p) && !/\.(md|ts|py)$/i.test(p) || /^data\/local\//.test(p));
    expect(bad).toEqual([]);
  });
});
