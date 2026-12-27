// The text of a switched chat's hand-overs stays in main: a window's copy of a segment says that there is one, and main
// puts the hand-over back when the window writes that segment, or a copy of it (a fork), again.
// @host-portable: loads in the Host process without Electron (host/boundary.json)

/**
 * The hand-overs windows were given copies of, by the number each copy carries (`held`). One is kept while the app runs,
 * so a copy of it can be written after its chat was deleted or given a newer one.
 * @type {Map<number, any>}
 */
const given = new Map();
/** @type {WeakMap<object, number>} */
const numbers = new WeakMap();

/** A segment's hand-over as a window gets it: everything but the text. @param {any} handoff */
function windowHandoff(handoff) {
  if (typeof handoff?.text !== 'string') return handoff;
  let held = numbers.get(handoff);
  if (held === undefined) {
    held = given.size + 1;
    numbers.set(handoff, held);
    given.set(held, handoff);
  }
  const { text: _text, ...rest } = handoff;
  return { ...rest, held };
}

/**
 * A window's copy of a hand-over, whole again: the one it was copied from. `kept` is what the record being written holds
 * for that segment: a copy whose text can't be found is never written over a hand-over that has one.
 * @param {any} handoff the window's @param {any} [kept]
 */
function wholeHandoff(handoff, kept) {
  if (handoff?.held === undefined) return handoff;
  const source = given.get(handoff.held);
  if (source) return source;
  if (typeof kept?.text === 'string') return kept;
  const { held: _held, ...rest } = handoff;
  return rest;
}

/** The texts a window asks for before it draws a chat's dividers, by their numbers. @param {unknown} held */
function handoffTexts(held) {
  /** @type {Record<number, string>} */
  const texts = {};
  for (const n of Array.isArray(held) ? held : []) {
    const handoff = given.get(n);
    if (handoff) texts[n] = handoff.text;
  }
  return texts;
}

module.exports = { windowHandoff, wholeHandoff, handoffTexts };
