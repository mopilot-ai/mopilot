// ACP's `env_var` sign-in method, read the same way by main (which keeps and injects the values) and the window (which asks for them): the variables it names, and the page that says where to get them.

/**
 * The only names a typed value may set: a credential's, or where a service is (its address, project or region).
 * Anything else (PATH, a proxy, a certificate bundle, an interpreter's options) would let the advertisement change what
 * runs or how it connects.
 */
const CREDENTIAL = /^(?!(?:LD|DYLD)_)[A-Z][A-Z0-9_]{0,100}_(?:API_KEY|KEY|TOKEN|SECRET)$/;
const PLACE = /^(?!(?:LD|DYLD)_)[A-Z][A-Z0-9_]{0,100}_(?:BASE_URL|PROJECT|REGION)$/;
/** A name as it can be shown: one line, nothing invisible. */
const shown = (name) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?').slice(0, 80);

/** Whether a variable holds a credential: its value is never repeated. */
export const isCredential = (name) => CREDENTIAL.test(name);

const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

/**
 * What an auth method asks for when it is an `env_var` one (type at the top, or in `_meta` as some agents send it), or
 * null: another kind, or it names nothing. `needs`: required variables MoPilot doesn't set, so a person is told.
 */
export function envVarsOf(method) {
  const m = record(method);
  const source = m?.type === 'env_var' ? m : record(m?._meta)?.type === 'env_var' ? m._meta : null;
  if (!source) return null;
  const needs = [];
  const vars = (Array.isArray(source.vars) ? source.vars : []).flatMap((v) => {
    const name = record(v)?.name;
    if (typeof name !== 'string') return [];
    if (!CREDENTIAL.test(name) && !PLACE.test(name)) {
      if (v.optional !== true && name.trim()) needs.push(shown(name));
      return [];
    }
    // an address, project or region is read as it is typed
    return [{ name, label: text(v.label) ?? name, secret: !PLACE.test(name) && v.secret !== false, optional: v.optional === true }];
  });
  const link = text(source.link);
  if (!vars.length && !needs.length) return null;
  return { vars, link: link && /^https:\/\//i.test(link) ? link : null, ...(needs.length ? { needs } : {}) };
}
