// Vehicle profile: SPEC Routing logic item 1. Saved in this browser only (localStorage).
import type { VehicleProfile } from '@check/types';

export interface StoredProfile {
  profile: VehicleProfile;
  /** True once the driver has said these values match their truck. Presets start unconfirmed. */
  confirmed: boolean;
  /** Which preset the values came from, if any. */
  preset: PresetId | null;
  savedAt: string;
}

export type PresetId = 'rigid-general' | 'semi-general';

/**
 * Starting points only: Australian general access dimension limits and general mass limits (GML) for a
 * 3-axle rigid (steer + tandem drive) and a 6-axle semi (steer + tandem drive + tri-axle trailer).
 * Source: NHVR, Heavy Vehicle (Mass, Dimension and Loading) National Regulation, general access limits.
 * They are the maximum for general access, not the driver's truck: the form asks the driver to check each one.
 */
export const PRESETS: Record<PresetId, { name: string; profile: VehicleProfile }> = {
  'rigid-general': {
    name: 'General access rigid (3 axles)',
    profile: {
      type: 'rigid',
      heightM: 4.3,
      widthM: 2.5,
      lengthM: 12.5,
      grossMassT: 22.5,
      axleCount: 3,
      axleGroupMassesT: [6, 16.5],
      trailer: 'none',
      massScheme: 'GML',
    },
  },
  'semi-general': {
    name: 'General access semi (6 axles)',
    profile: {
      type: 'semi',
      heightM: 4.3,
      widthM: 2.5,
      lengthM: 19,
      grossMassT: 42.5,
      axleCount: 6,
      axleGroupMassesT: [6, 16.5, 20],
      trailer: 'semi-trailer',
      massScheme: 'GML',
    },
  },
};

export const TYPE_OPTIONS: { value: VehicleProfile['type']; label: string; comingLater?: boolean }[] = [
  { value: 'rigid', label: 'Rigid' },
  { value: 'semi', label: 'Semi (prime mover + trailer)' },
  { value: 'b-double', label: 'B-double', comingLater: true },
];

export const TRAILER_OPTIONS: { value: VehicleProfile['trailer']; label: string; comingLater?: boolean }[] = [
  { value: 'none', label: 'No trailer' },
  { value: 'semi-trailer', label: 'Semi-trailer' },
  { value: 'dog-trailer', label: 'Dog trailer' },
  { value: 'pig-trailer', label: 'Pig trailer' },
  { value: 'b-double-set', label: 'B-double set', comingLater: true },
];

export const SCHEME_OPTIONS: { value: VehicleProfile['massScheme']; label: string; note: string }[] = [
  { value: 'GML', label: 'GML', note: 'General Mass Limits' },
  { value: 'CML', label: 'CML', note: 'Concessional Mass Limits (needs accreditation)' },
  { value: 'HML', label: 'HML', note: 'Higher Mass Limits (needs accreditation, HML network only)' },
];

/** Sanity ranges for typed values. Outside these the value is rejected (likely a typo or wrong unit). */
export const RANGES = {
  heightM: { min: 1, max: 6, unit: 'm', label: 'Height' },
  widthM: { min: 1, max: 4, unit: 'm', label: 'Width' },
  lengthM: { min: 3, max: 60, unit: 'm', label: 'Length' },
  grossMassT: { min: 1, max: 200, unit: 't', label: 'Gross mass' },
  axleCount: { min: 2, max: 20, unit: '', label: 'Axle count' },
} as const;
export const AXLE_GROUP_RANGE = { min: 0.5, max: 40 };

export type NumericField = keyof typeof RANGES;

export function emptyProfile(): VehicleProfile {
  return {
    type: 'rigid',
    heightM: null,
    widthM: null,
    lengthM: null,
    grossMassT: null,
    axleCount: null,
    axleGroupMassesT: [null, null],
    trailer: 'none',
    massScheme: 'GML',
  };
}

const KEY = 'truckmaps.profile.v1';

export function loadProfile(): StoredProfile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as StoredProfile;
      if (s && s.profile && typeof s.profile.type === 'string') return s;
    }
  } catch {
    /* fall through to the default */
  }
  // First run: start from the general access rigid preset, unconfirmed.
  return { profile: structuredClone(PRESETS['rigid-general'].profile), confirmed: false, preset: 'rigid-general', savedAt: '' };
}

export function saveProfile(s: StoredProfile): StoredProfile {
  const out = { ...s, savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(KEY, JSON.stringify(out));
  } catch {
    /* storage full or blocked: the profile still works for this session */
  }
  return out;
}

export interface ProfileIssues {
  errors: Partial<Record<NumericField | 'axleGroups' | 'type' | 'trailer', string>>;
  /** Fields left empty: route checks for them will be Unknown. */
  missing: string[];
  warnings: string[];
}

export function checkProfile(p: VehicleProfile): ProfileIssues {
  const errors: ProfileIssues['errors'] = {};
  const missing: string[] = [];
  const warnings: string[] = [];
  for (const k of Object.keys(RANGES) as NumericField[]) {
    const v = p[k];
    const r = RANGES[k];
    if (v === null) missing.push(r.label);
    else if (!Number.isFinite(v) || v < r.min || v > r.max) errors[k] = `${r.label} must be ${r.min} to ${r.max}${r.unit ? ' ' + r.unit : ''}`;
  }
  if (p.axleCount !== null && !Number.isInteger(p.axleCount)) errors.axleCount = 'Axle count must be a whole number';
  if (p.axleGroupMassesT.length === 0) missing.push('Axle group masses');
  if (p.axleGroupMassesT.some((m) => m === null)) missing.push('Some axle group masses');
  if (p.axleGroupMassesT.some((m) => m !== null && (m < AXLE_GROUP_RANGE.min || m > AXLE_GROUP_RANGE.max)))
    errors.axleGroups = `Each axle group must be ${AXLE_GROUP_RANGE.min} to ${AXLE_GROUP_RANGE.max} t`;
  if (p.type === 'b-double' || p.trailer === 'b-double-set') errors.type = 'B-doubles are coming later';
  if (p.type === 'rigid' && p.trailer === 'semi-trailer') errors.trailer = 'A rigid cannot tow a semi-trailer';
  if (p.type === 'semi' && p.trailer !== 'semi-trailer') errors.trailer = 'A semi needs a semi-trailer';
  const groups = p.axleGroupMassesT.filter((m): m is number => m !== null);
  if (p.grossMassT !== null && groups.length === p.axleGroupMassesT.length && groups.length > 0) {
    const sum = Math.round(groups.reduce((a, b) => a + b, 0) * 10) / 10;
    if (Math.abs(sum - p.grossMassT) > 0.05)
      warnings.push(`Axle groups add up to ${sum} t but gross mass is ${p.grossMassT} t. Check both.`);
  }
  return { errors, missing, warnings };
}
