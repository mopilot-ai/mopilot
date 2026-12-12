// The flag catalog lifecycle checks: UTC removal dates and diagnostics for malformed definitions.
/** Today in UTC as YYYY-MM-DD, the form removal dates are written in. */
export const flagDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** Past its removal date: the flag should be gone. A flag may still exist on its removal date itself. */
export const flagExpired = (def, today) => def.remove !== 'permanent' && def.remove < today;

const isDay = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(s);
};

/** What is wrong with each definition, one line per problem naming the key and its owner; empty when all are sound. */
export function flagDefProblems(defs, today) {
  const out = [];
  const seen = new Set();
  for (const d of defs) {
    const who = `${d.key} (owner ${d.owner || 'missing'})`;
    if (seen.has(d.key)) out.push(`${who}: defined twice`);
    seen.add(d.key);
    if (typeof d.owner !== 'string' || !d.owner.trim()) out.push(`${who}: no owner`);
    if (typeof d.description !== 'string' || !d.description.trim()) out.push(`${who}: no description`);
    if (typeof d.default !== 'boolean') out.push(`${who}: default is not a boolean`);
    if (d.mode !== 'kill' && d.mode !== 'toggle') out.push(`${who}: remote mode must be kill or toggle`);
    if (d.remove === 'permanent') {
      if (d.mode === 'toggle') out.push(`${who}: a toggle flag needs a removal date`);
    } else if (!isDay(d.remove)) out.push(`${who}: removal date must be YYYY-MM-DD or permanent`);
    else if (flagExpired(d, today)) out.push(`${who}: past its removal date ${d.remove}; remove the flag`);
  }
  return out;
}
