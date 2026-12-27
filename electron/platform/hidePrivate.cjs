// Main's copy of the "Hide private details" setting: the View menu's check, and what main writes outside the page (notifications, the menu-bar list).
const { maskPrivate } = require('../../shared/privateDetails.mjs');

let hidden = false;
/** The signed-in accounts' names as a window last gave them. @type {string[]} */
let names = [];

/** @param {unknown} value the setting as saved */
function setHidden(value) {
  hidden = value === true;
}
/** @param {unknown} value the names a window hides (src/session/privateNames.ts); true when they changed */
function setNames(value) {
  const next = Array.isArray(value) ? value.filter((n) => typeof n === 'string') : [];
  const changed = next.join('\n') !== names.join('\n');
  names = next;
  return changed;
}
const isHidden = () => hidden;
/** @param {string} text */
const masked = (text) => (hidden ? maskPrivate(text, names) : text);

module.exports = { setHidden, setNames, isHidden, masked };
