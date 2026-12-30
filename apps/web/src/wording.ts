// All route-status wording lives here (SPEC safety rule 2). Never use "safe" or "legal" anywhere in the UI.
import type { RouteStatus } from '@check/types';

export const STATUS_TEXT: Record<RouteStatus, string> = {
  BLOCKED: 'Blocked: exceeds known limit',
  UNVERIFIED: 'Unverified: checks could not run',
  UNKNOWN_ITEMS: 'Unknown limit',
  NO_KNOWN_RESTRICTION: 'No known restriction found',
};

/** Short glyph shown with the colour so status never depends on colour alone. No tick marks (QA R2-04). */
export const STATUS_GLYPH: Record<RouteStatus, string> = {
  BLOCKED: '✕',
  UNVERIFIED: '!',
  UNKNOWN_ITEMS: '?',
  NO_KNOWN_RESTRICTION: 'i',
};

export const DISCLAIMER = 'Prototype, not certified for real loads.';
export const SIGNS_OVERRIDE = 'Road signs and permit conditions override this app. Always follow them.';
