// Types for the flag domain list (shared/flags/index.mjs).
import type { FlagDef } from '../flagDefs.mjs';

export const FLAG_DOMAINS: Readonly<Record<string, readonly Omit<FlagDef, 'win32'>[]>>;
export const FLAG_PREFIXES: Readonly<Record<string, readonly string[]>>;
