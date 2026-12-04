// An ACP agent's own modes and config options on a machine's chat (`chat.setMode`, `chat.setConfigOption`, feature `acpModes`): the feature both ends declare and the one rule for what a request may carry, so the Mac, the phone and the Host read one contract. Raw ACP ids and values: the agent's own, as it advertised them.

/** The feature both ends declare before either call is sent; an older Host is refused (feature_missing), never sent a request it would drop. */
export const ACP_MODES_FEATURE = 'acpModes';

/** The longest id and string value a request may carry: an agent's ids are short words. */
const ID_MAX = 200;
const VALUE_MAX = 500;

/** @param {unknown} v @param {string} what @param {(message: string) => Error} bad */
function idOf(v, what, bad) {
  if (typeof v !== 'string' || !v || v.length > ID_MAX || /[\u0000-\u001f\u007f]/.test(v))
    throw bad(`Give ${what} of 1 to ${ID_MAX} characters.`);
  return v;
}

/**
 * A config value as the wire takes it: text, a finite number, a boolean, or null (Automatic: the agent keeps its own).
 * @param {unknown} v @param {(message: string) => Error} bad
 */
function valueOf(v, bad) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.length <= VALUE_MAX && !/[\u0000-\u001f\u007f]/.test(v)) return v;
  throw bad('Give the setting a text, number, true/false or null value.');
}

/** @param {{ effect: (p: any) => object, bad: (message: string) => Error }} kit */
export const modeParsers = ({ effect, bad }) => ({
  'chat.setMode': (/** @type {any} */ p) => ({ ...effect(p), modeId: idOf(p.modeId, 'a mode id', bad) }),
  'chat.setConfigOption': (/** @type {any} */ p) => ({
    ...effect(p),
    configId: idOf(p.configId, 'a setting id', bad),
    value: valueOf(p.value, bad),
  }),
});
