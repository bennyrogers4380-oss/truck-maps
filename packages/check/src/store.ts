// Loader for the pipeline's public store export, format 'truck-maps.store.v1' (pipeline/EXPORT.md, D&R).
// Strict: anything malformed throws, and checkRoute turns a throw into UNVERIFIED (SPEC safety 4).
// Provenance is built only from what the file says (row confidence + its source's name, licence and retrieval
// date). Nothing is defaulted: a row whose provenance is incomplete reaches the engine incomplete and is UNKNOWN.
import type { AxleGroupType, Provenance, Restriction, StoreData, StoreLoader, UnderEntry } from './types';

export const STORE_FORMAT = 'truck-maps.store.v1';

export interface StoreSource {
  name?: string; publisher?: string; licence?: string; licenceUrl?: string; attribution?: string;
  retrievedAt?: string; dataTimestamp?: string; url?: string;
}

/** A non-OSM row that couldn't be tied to a way: a map hazard only, never attached to a way or used to clear. */
export interface UnmatchedRow {
  id: string; kind: string; value: number | null; rawValue?: string; lon: number; lat: number;
  source: string; confidence?: string; appliesTo?: string; name?: string;
}

export interface LoadedStore extends StoreData {
  format: typeof STORE_FORMAT;
  generatedAt?: string;
  bbox?: [number, number, number, number];
  sources: Record<string, StoreSource>;
  unmatched: UnmatchedRow[];
}

export interface StoreOptions {
  /** Test builds only. A production load fails (UNVERIFIED) if any row is marked as a fixture (SPEC safety 6). */
  allowFixtures?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function fail(msg: string): never { throw new Error(`store file: ${msg}`); }

function provenance(sourceKey: unknown, confidence: unknown, sources: Record<string, StoreSource>): Provenance {
  const s = typeof sourceKey === 'string' ? sources[sourceKey] : undefined;
  // Missing pieces stay empty strings: the engine's provenance check then marks the row UNKNOWN.
  return {
    source: s?.name ?? '',
    licence: s?.licence ?? '',
    retrievedAt: s?.retrievedAt ?? '',
    confidence: (str(confidence) ?? '') as Provenance['confidence'],
  };
}

/** Parse a 'truck-maps.store.v1' document (already JSON-parsed) into the engine's StoreData. */
export function parseStoreV1(doc: unknown, opts: StoreOptions = {}): LoadedStore {
  if (!isObj(doc)) fail('not a JSON object');
  if (doc.format !== STORE_FORMAT) fail(`format is ${JSON.stringify(doc.format)}, expected "${STORE_FORMAT}"`);
  if (!isObj(doc.ways)) fail('"ways" is missing or not an object');
  const sources: Record<string, StoreSource> = {};
  if (doc.sources !== undefined) {
    if (!isObj(doc.sources)) fail('"sources" is not an object');
    for (const [k, v] of Object.entries(doc.sources)) {
      if (!isObj(v)) fail(`source ${k} is not an object`);
      sources[k] = v as StoreSource;
    }
  }
  if (doc.loadedNetworks !== undefined && (!Array.isArray(doc.loadedNetworks) || doc.loadedNetworks.some(x => typeof x !== 'string'))) {
    fail('"loadedNetworks" is not a list of names');
  }

  const restrictions: Restriction[] = [];
  const under: Record<number, UnderEntry[]> = {};
  for (const [key, way] of Object.entries(doc.ways)) {
    if (!/^\d+$/.test(key)) fail(`way key ${JSON.stringify(key)} is not an OSM way ID`);
    const wayId = Number(key);
    if (!isObj(way)) fail(`way ${key} is not an object`);
    if (way.r !== undefined) {
      if (!Array.isArray(way.r)) fail(`way ${key}: "r" is not a list`);
      for (const row of way.r) {
        if (!isObj(row)) fail(`way ${key}: a row is not an object`);
        if (typeof row.id !== 'string' || !row.id) fail(`way ${key}: a row has no id`);
        if (typeof row.kind !== 'string') fail(`row ${row.id}: no kind`);
        if (!('value' in row)) fail(`row ${row.id}: no value field (null = unknown must be written)`);
        if (row.value !== null && typeof row.value !== 'number') fail(`row ${row.id}: value is not a number or null`);
        if (row.fixture === true && !opts.allowFixtures) fail(`row ${row.id} is a test fixture (never allowed outside tests)`);
        const r: Restriction = {
          id: row.id, osmWayId: wayId, kind: row.kind as Restriction['kind'], value: row.value as number | null,
          provenance: provenance(row.source, row.confidence, sources),
        };
        if (str(row.rawValue) !== undefined) r.rawValue = row.rawValue as string;
        if (str(row.rawTag) !== undefined) r.rawTag = row.rawTag as string;
        if (str(row.rawUnit) !== undefined) r.rawUnit = row.rawUnit as string;
        if (str(row.axleGroup) !== undefined) r.groupType = row.axleGroup as AxleGroupType;
        if (str(row.direction) !== undefined) r.direction = row.direction as Restriction['direction'];
        if (str(row.appliesTo) !== undefined) r.appliesTo = row.appliesTo as string;
        if (str(row.variant) !== undefined) r.variant = row.variant as string;
        if (str(row.matchMethod) !== undefined) r.matchMethod = row.matchMethod as string;
        if (typeof row.osmWayVersion === 'number') r.osmWayVersion = row.osmWayVersion;
        if (row.fixture === true) r.fixture = true;
        restrictions.push(r);
      }
    }
    if (way.under !== undefined) {
      if (!Array.isArray(way.under)) fail(`way ${key}: "under" is not a list`);
      const list: UnderEntry[] = [];
      for (const u of way.under) {
        if (!isObj(u)) fail(`way ${key}: an under entry is not an object`);
        // Anything but an exact 'under' is treated as unsettled (UNKNOWN height), never as "not under".
        const status: UnderEntry['status'] = u.status === 'under' ? 'under' : 'unknown';
        const e: UnderEntry = { status, provenance: provenance(u.source, u.confidence, sources) };
        if (typeof u.structure === 'number' && Number.isSafeInteger(u.structure)) e.structureWayId = u.structure;
        else if (typeof u.structure === 'string' && u.structure) e.structureRef = u.structure;
        else if (status === 'under') fail(`way ${key}: an under entry has no structure`);
        // 'unknown' entries: structure is null (which way is on top isn't known); otherWay = the crossed way.
        if (typeof u.otherWay === 'number' && Number.isSafeInteger(u.otherWay)) e.otherWayId = u.otherWay;
        if (typeof u.method === 'string') e.method = u.method;
        list.push(e);
      }
      if (list.length) under[wayId] = list;
    }
  }

  const unmatched: UnmatchedRow[] = [];
  if (doc.unmatched !== undefined) {
    if (!Array.isArray(doc.unmatched)) fail('"unmatched" is not a list');
    for (const u of doc.unmatched) {
      if (!isObj(u)) fail('an unmatched row is not an object');
      if (u.fixture === true && !opts.allowFixtures) fail(`unmatched row ${String(u.id)} is a test fixture`);
      unmatched.push(u as unknown as UnmatchedRow);
    }
  }

  return {
    format: STORE_FORMAT,
    generatedAt: str(doc.generatedAt),
    bbox: Array.isArray(doc.bbox) ? doc.bbox as LoadedStore['bbox'] : undefined,
    sources, restrictions, under, unmatched,
    loadedNetworks: (doc.loadedNetworks as string[] | undefined) ?? [],
  };
}

/**
 * A StoreLoader for checkRoute. `getDoc` is called on EVERY check (no cache here: a reroute must see the
 * current data, SPEC routing 9), e.g. `() => fetch(url, { cache: 'no-store' }).then(r => r.json())` in a browser
 * or a file read in the API. Any error, bad JSON or wrong format => checkRoute returns UNVERIFIED.
 */
export function storeLoader(getDoc: () => Promise<unknown> | unknown, opts: StoreOptions = {}): StoreLoader {
  return async () => {
    let doc = await getDoc();
    if (typeof doc === 'string') doc = JSON.parse(doc);
    return parseStoreV1(doc, opts);
  };
}
