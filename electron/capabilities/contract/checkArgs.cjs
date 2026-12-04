// What a tool call's arguments must be before its handler runs: the top level of the tool's JSON schema. @host-portable: loads in the Host process without Electron (host/boundary.json).

const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

/** Checks args against the top level of a JSON schema (required keys and property types); returns an error or null. */
function checkArgs(schema, args) {
  if (!schema) return null;
  if (typeOf(args) !== 'object') return 'arguments must be an object';
  for (const k of schema.required || []) if (args[k] === undefined) return `missing argument: ${k}`;
  for (const [k, p] of Object.entries(schema.properties || {})) {
    if (args[k] === undefined || !p || !p.type) continue;
    const t = typeOf(args[k]);
    const want = [].concat(p.type);
    if (!want.includes(t) && !(t === 'integer' && want.includes('number'))) return `argument ${k} must be ${want.join(' or ')}`;
  }
  return null;
}

module.exports = { checkArgs };
