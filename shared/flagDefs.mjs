// Every feature flag, defined once per domain (shared/flags/*.mjs): default, owner, removal date and remote mode, read by main, the web and the tests.
import { FLAG_DOMAINS } from './flags/index.mjs';

export const FLAG_DEFS = Object.freeze(
  Object.values(FLAG_DOMAINS)
    .flat()
    .map((d) => Object.freeze(d)),
);

/** Every key, in definition order. */
export const FLAG_KEYS = Object.freeze(FLAG_DEFS.map((d) => d.key));

export { flagDay, flagDefProblems, flagExpired } from './flagValidation.mjs';
