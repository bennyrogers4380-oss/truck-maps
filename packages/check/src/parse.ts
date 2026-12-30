import type { RestrictionKind } from './types';

const LENGTH_KINDS = new Set<RestrictionKind>(['maxheight', 'maxwidth', 'maxlength']);
const MASS_KINDS = new Set<RestrictionKind>(['maxweight', 'maxaxleload', 'max_axle_group']);

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const METRIC = new RegExp(String.raw`^${NUM}\s*(m|metres?|meters?|cm|mm)?$`);
const IMPERIAL = new RegExp(
  String.raw`^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|′)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches|″|'')?)?$`);
const MASS = new RegExp(String.raw`^${NUM}\s*(t|tonnes?|tons?|kg|lbs?|st)?$`);

/** "4,2" is a comma decimal; "5,000" (comma + exactly 3 digits) is ambiguous, so it is not read. */
function num(s: string): number | null {
  if (/,\d{3}$/.test(s)) return null;
  const v = Number(s.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

const positive = (v: number | null): number | null => (v !== null && Number.isFinite(v) && v > 0 ? v : null);

/**
 * Parse a raw OSM limit tag into metres (height/width/length) or tonnes (weight/axle load).
 * Returns null when the text can't be read. null means UNKNOWN, never "unlimited": values such as
 * "default", "none", "signed", "inf", "unknown" or a unit we don't know all give null.
 */
export function parseLimit(kind: RestrictionKind, raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  if (LENGTH_KINDS.has(kind)) {
    const imp = IMPERIAL.exec(s);
    if (imp) {
      const ft = Number(imp[1]);
      const inch = imp[2] === undefined ? 0 : Number(imp[2]);
      if (inch >= 12) return null;
      return positive(ft * 0.3048 + inch * 0.0254);
    }
    const m = METRIC.exec(s);
    if (!m) return null;
    const v = num(m[1]);
    if (v === null) return null;
    const unit = m[2] ?? 'm';
    const factor = unit === 'cm' ? 0.01 : unit === 'mm' ? 0.001 : 1;
    return positive(v * factor);
  }

  if (MASS_KINDS.has(kind)) {
    const m = MASS.exec(s);
    if (!m) return null;
    const v = num(m[1]);
    if (v === null) return null;
    const unit = m[2] ?? 't';
    const factor = unit === 'kg' ? 0.001
      : unit === 'lb' || unit === 'lbs' ? 0.00045359237
      : unit === 'st' ? 0.90718474 // OSM "st" = short ton
      : unit === 'ton' || unit === 'tons' ? null // ambiguous (short/long/metric): not read
      : 1;
    return factor === null ? null : positive(v * factor);
  }

  return null; // closure / network have no numeric limit
}
