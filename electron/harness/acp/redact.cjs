// Keeps the values a person typed to sign a harness in (acp/envAuth.cjs) out of what its process says: stderr, even a value cut across two writes, and the errors it answers with.
const MARK = '[REDACTED:key]';
/** A shorter value is no credential, and hiding it would eat ordinary words. */
const SHORTEST = 6;

/** @param {string[]} [secrets] the values to hide; with none, everything passes as it is */
function createRedactor(secrets = []) {
  // longest first: one value holding another goes whole
  const hidden = [...new Set(secrets.filter((s) => typeof s === 'string' && s.length >= SHORTEST))].sort((a, b) => b.length - a.length);
  /** Where values stand in `text`, overlapping ones as one stretch. */
  const spans = (/** @type {string} */ text) => {
    const found = hidden.flatMap((s) => {
      const at = [];
      for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) at.push([i, i + s.length]);
      return at;
    });
    /** @type {number[][]} */
    const whole = [];
    for (const [from, to] of found.sort((a, b) => a[0] - b[0])) {
      const last = whole.at(-1);
      if (last && from < last[1]) last[1] = Math.max(last[1], to);
      else whole.push([from, to]);
    }
    return whole;
  };
  const hide = (/** @type {string} */ text) => {
    let out = '';
    let done = 0;
    for (const [from, to] of spans(text)) {
      out += text.slice(done, from) + MARK;
      done = to;
    }
    return out + text.slice(done);
  };
  let held = '';
  let ended = false;
  /** How much of the end of `text` may be the start of a value whose rest has not arrived. */
  const open = (/** @type {string} */ text) => {
    let most = 0;
    for (const s of hidden) {
      for (let n = Math.min(s.length - 1, text.length); n > most; n--) {
        if (text.endsWith(s.slice(0, n))) most = n;
      }
    }
    return most;
  };
  return {
    /**
     * The next chunk as it may be passed on: an end that may start a value waits for the next one. After end(), nothing:
     * a late chunk may be the rest of a value whose start is already gone.
     */
    push(/** @type {string | Buffer} */ chunk) {
      if (!hidden.length) return String(chunk);
      if (ended) return '';
      const text = held + String(chunk);
      let cut = text.length - open(text);
      // a whole value standing across the cut waits with what follows it
      for (const [from, to] of spans(text)) if (from < cut && to > cut) cut = from;
      held = text.slice(cut);
      return hide(text.slice(0, cut));
    },
    /** What was still waiting when the process ended; enough of a value to matter is hidden. */
    end() {
      const rest = held.length >= SHORTEST ? MARK : held;
      held = '';
      ended = true;
      return rest;
    },
    /** `error` with every value gone from its words and detail; the same object, so its kind and code stay. */
    error(/** @type {any} */ error) {
      if (!hidden.length || !error || typeof error !== 'object') return error;
      for (const key of ['message', 'said', 'stack', 'data']) if (error[key] !== undefined) error[key] = deep(error[key]);
      return error;
    },
    text: hide,
  };
  /** @param {any} value @returns {any} */
  function deep(value) {
    if (typeof value === 'string') return hide(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
    return value;
  }
}

module.exports = { createRedactor };
