// Types for orcaScripts.mjs.
export const MAX_ORCA_YAML_BYTES: number;
export const MAX_ORCA_YAML_FIELD_BYTES: number;
export function parseOrcaScripts(content: string): { ok: true; setup: string; archive: string } | { ok: false; reason: string };
