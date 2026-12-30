// Truck API (M2). POST /route, GET /health. Binds 127.0.0.1; the phone reaches it through a Cloudflare Tunnel.
// Env: API_PORT (8787), VALHALLA_URL (http://127.0.0.1:8002), STORE_PATH (apps/web/public/data/restrictions-seq.v1.json),
//      ALLOWED_ORIGINS (comma list, default: localhost dev origins; "*" allows any).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseStoreV1, storeLoader } from '@truck-maps/check';
import { planRoutes, type CandidatesV1, type CandidateQuery } from './plan';
import { InputError, parseRequest } from './vehicle';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PORT = Number(process.env.API_PORT ?? 8787);
const VALHALLA_URL = (process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002').replace(/\/$/, '');
const STORE_PATH = process.env.STORE_PATH ?? path.join(REPO, 'apps/web/public/data/restrictions-seq.v1.json');
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173')
  .split(',').map((s) => s.trim()).filter(Boolean);
const VALHALLA_TIMEOUT_MS = Number(process.env.VALHALLA_TIMEOUT_MS ?? 10_000); // a route takes well under 1 s once up

// truck_route.py serves one request at a time: queue ours so a second phone doesn't get a refused connection.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

async function fetchCandidates(q: CandidateQuery): Promise<CandidatesV1> {
  return serial(async () => {
    const res = await fetch(`${VALHALLA_URL}/route`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(VALHALLA_TIMEOUT_MS),
      body: JSON.stringify({ from: q.from, to: q.to, alternates: q.alternates, vehicle: q.vehicle, exclude_locations: q.exclude_locations }),
    });
    const body = (await res.json().catch(() => null)) as (CandidatesV1 & { error?: string }) | null;
    if (!res.ok || !body) throw new Error(body?.error ?? `routing service answered HTTP ${res.status}`);
    if (body.format !== 'truck-maps.candidates.v1') throw new Error(`unexpected candidate format ${JSON.stringify(body.format)}`);
    return body;
  });
}

// Re-read on every check: a reroute or a new request always sees the current file (no cache).
const load = storeLoader(() => readFile(STORE_PATH, 'utf8'));

function cors(req: IncomingMessage, res: ServerResponse) {
  const o = req.headers.origin;
  if (o && (ORIGINS.includes('*') || ORIGINS.includes(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function send(res: ServerResponse, code: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(data);
}

async function readBody(req: IncomingMessage, max = 20_000): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new InputError('request too large');
    chunks.push(c as Buffer);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new InputError('request body is not valid JSON'); }
}

async function health() {
  const out: Record<string, unknown> = { format: 'truck-maps.api-health.v1', checkedAt: new Date().toISOString() };
  try {
    const r = await fetch(`${VALHALLA_URL}/health`, { signal: AbortSignal.timeout(5000) });
    out.routing = { ok: r.ok, ...(await r.json().catch(() => ({}))) };
  } catch (e) {
    out.routing = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  try {
    const s = parseStoreV1(JSON.parse(await readFile(STORE_PATH, 'utf8')));
    out.store = { ok: true, format: s.format, generatedAt: s.generatedAt, sources: Object.keys(s.sources), loadedNetworks: s.loadedNetworks ?? [] };
  } catch (e) {
    out.store = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  out.ok = (out.routing as { ok: boolean }).ok && (out.store as { ok: boolean }).ok;
  if (!out.ok) out.verification = 'UNVERIFIED';
  return out;
}

const server = createServer(async (req, res) => {
  cors(req, res);
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && url.pathname === '/health') { const h = await health(); return send(res, h.ok ? 200 : 503, h); }
    if (req.method === 'POST' && url.pathname === '/route') {
      const r = parseRequest(await readBody(req));
      const set = await planRoutes(r, { fetchCandidates, load });
      return send(res, set.error ? 502 : 200, set);
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    if (e instanceof InputError) return send(res, 400, { error: e.message, routes: [], verification: 'UNVERIFIED' });
    console.error(e);
    send(res, 500, { error: `server error: ${e instanceof Error ? e.message : String(e)}`, routes: [], verification: 'UNVERIFIED' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Truck API on http://127.0.0.1:${PORT} (routing ${VALHALLA_URL}, store ${STORE_PATH})`);
});
