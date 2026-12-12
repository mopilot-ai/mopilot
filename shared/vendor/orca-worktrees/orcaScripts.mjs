// Copied from Orca (MIT, Copyright (c) 2026 Lovecast Inc.), adapted: the setup and archive scripts of an orca.yaml, within Orca's size limits.
import yaml from 'js-yaml';

export const MAX_ORCA_YAML_BYTES = 256 * 1024;
export const MAX_ORCA_YAML_FIELD_BYTES = 64 * 1024;

const bytes = (/** @type {string} */ text) => new TextEncoder().encode(text).length;
const record = (/** @type {unknown} */ v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : null;
const script = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.trim() : '');

/**
 * The scripts of an orca.yaml's text. A file that is too large, isn't valid YAML (a key written twice included) or has a
 * script of the wrong type or size supplies nothing, and says why.
 * @param {string} content
 * @returns {{ ok: true, setup: string, archive: string } | { ok: false, reason: string }}
 */
export function parseOrcaScripts(content) {
  if (content.length > MAX_ORCA_YAML_BYTES || bytes(content) > MAX_ORCA_YAML_BYTES)
    return { ok: false, reason: 'it is larger than 256 KB' };
  let root;
  try {
    root = yaml.load(content);
  } catch (error) {
    const line = /** @type {{ mark?: { line?: number } }} */ (error).mark?.line;
    return { ok: false, reason: line === undefined ? 'it is not valid YAML' : `it is not valid YAML (line ${line + 1})` };
  }
  if (root == null) return { ok: true, setup: '', archive: '' };
  const doc = record(root);
  if (!doc) return { ok: false, reason: 'it is not a map of settings' };
  const scripts = doc.scripts === undefined ? {} : record(doc.scripts);
  if (!scripts) return { ok: false, reason: '`scripts` is not a map' };
  for (const key of ['setup', 'archive']) {
    const value = scripts[key];
    if (value != null && typeof value !== 'string') return { ok: false, reason: `\`scripts.${key}\` is not text` };
    if (bytes(script(value)) > MAX_ORCA_YAML_FIELD_BYTES) return { ok: false, reason: `\`scripts.${key}\` is larger than 64 KB` };
  }
  return { ok: true, setup: script(scripts.setup), archive: script(scripts.archive) };
}
