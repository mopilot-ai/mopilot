// The one check every model write to MoMo's memory passes (the background pass, the save tool, the store itself): nothing secret-looking, no hidden characters, nothing that reads as an order to the assistant, and nothing that names where something could be sent unless the owner said yes on a card. The text rules are the Host's (shared/momoCore/textChecks.mjs); what the report scrubber takes for a secret counts too. What the user types in the Memory tab is theirs and is not checked here.
const { looksSecret: secretText, looksLikeInstruction, hasHiddenText, namesDestination } = require('../../shared/momoCore/textChecks.mjs');
const { scrub } = require('../../shared/scrub.cjs');

/** Why each refusal, as a dropped op or a refused save says it. */
const REASONS = Object.freeze({
  secret: 'looks like a secret',
  hidden: 'holds hidden characters',
  instruction: 'reads as an order',
  destination: 'names where something goes, which needs your yes',
});

/** Whether `text` holds something taken for a secret (a key, a token, a password, a card number, a sign-in link). */
const looksSecret = (/** @type {string} */ text) =>
  /\[REDACTED:(?!computer-history\]|momo-context\])/.test(scrub(text)) || secretText(text);

/**
 * Why `text` may not become memory, or null. `confirmed`: the owner said yes to these words on a card, which a fact
 * naming a destination needs ('destination' is the one refusal a card lifts).
 * @param {string} text
 * @param {{ confirmed?: boolean }} [o]
 * @returns {keyof typeof REASONS | null}
 */
function memoryRefusal(text, { confirmed = false } = {}) {
  if (hasHiddenText(text)) return 'hidden';
  // as written, as the store will keep it (its runs of space and line breaks made single spaces), and line by line
  const forms = [text, text.trim().replace(/\s+/g, ' '), ...text.split('\n')];
  if (forms.some((t) => looksSecret(t))) return 'secret';
  if (forms.some((t) => looksLikeInstruction(t))) return 'instruction';
  if (!confirmed && forms.some((t) => namesDestination(t))) return 'destination';
  return null;
}

module.exports = { REASONS, looksSecret, memoryRefusal };
