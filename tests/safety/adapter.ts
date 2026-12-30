// Wires the real engine (packages/check) into QA's safety specs. Worker 152, 2026-12-30.
// packages/check exports the contract shape directly, so no mapping is needed.
import type { Engine } from './contract';
import { checkRoute, parseLimit } from '../../packages/check/src/index';

export const READY = true;

export const engine: Engine = { checkRoute, parseLimit };
