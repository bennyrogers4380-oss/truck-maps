// All route-status wording lives here (SPEC safety rule 2). Never use "safe" or "legal" anywhere in the UI.
// The status strings come from the check engine so the UI and engine messages always match.
import { WORDING } from '@truck-maps/check';
import type { RouteStatus } from './types';

export const STATUS_TEXT: Record<RouteStatus, string> = {
  BLOCKED: WORDING.blocked,
  UNVERIFIED: WORDING.unverified,
  UNKNOWN_ITEMS: WORDING.unknown,
  NO_KNOWN_RESTRICTION: WORDING.clear,
};
export const AT_LIMIT_TEXT: string = WORDING.atLimit;

/** Short glyph shown with the colour so status never depends on colour alone. No tick marks (QA R2-04). */
export const STATUS_GLYPH: Record<RouteStatus, string> = {
  BLOCKED: '✕',
  UNVERIFIED: '!',
  UNKNOWN_ITEMS: '?',
  NO_KNOWN_RESTRICTION: 'i',
};

export const DISCLAIMER = 'Prototype, not certified for real loads.';
export const SIGNS_OVERRIDE = 'Road signs and permit conditions override this app. Always follow them.';
