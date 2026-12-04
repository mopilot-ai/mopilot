// An ACP form shaped like opencode's question tool (choices, with a `<key>_custom` "(other)" text) read as the app's question card, and that card's answers written back as the form's typed values.

/** The card's answer words for a skipped question and a dismissed card (src/lib/answeredQuestions.ts says the same). */
const NO_PREFERENCE = '[No preference]';
const DISMISSED_ANSWER = '[User dismissed — do not proceed, wait for next instruction]';
/** "Other" picked with nothing typed: no words of the person's own to send. */
const OTHER_UNTYPED = 'Something else';
/** An option labelled as one of these would read as a skip, a dismissal or an empty Other. */
const SENTINELS = new Set([NO_PREFERENCE, DISMISSED_ANSWER, OTHER_UNTYPED]);

const choice = (/** @type {any} */ f) => (f.type === 'string' || f.type === 'array') && Array.isArray(f.options) && f.options.length > 0;
const own = (/** @type {any} */ f) => f.type === 'string' && !f.options;

/**
 * The companion text field of each choice field: `<key>_custom`, a plain string, as opencode sends a question that takes an answer of the person's own.
 * @param {{ fields: any[] }} form
 * @returns {Map<string, any> | null} choice key → its text field (or null); null when the form asks anything but choices
 */
function companions(form) {
  const fields = form?.fields;
  if (!Array.isArray(fields) || !fields.length) return null;
  const byKey = new Map(fields.map((f) => [f.key, f]));
  /** @type {Map<string, any>} */
  const out = new Map();
  const taken = new Set();
  for (const f of fields) {
    if (!choice(f)) continue;
    const other = byKey.get(`${f.key}_custom`);
    if (other && own(other)) {
      out.set(f.key, other);
      taken.add(other.key);
    } else out.set(f.key, null);
  }
  // every field is a choice or a choice's own-answer text
  if (!out.size || !fields.every((f) => out.has(f.key) || taken.has(f.key))) return null;
  // opencode's own shape, and nothing the card cannot show: at least one own-answer text (another agent's plain
  // choice form keeps its prompt on the form card), no required answer or default, and options the card tells apart
  // (and no length or count limit an answer could break)
  if (!taken.size || fields.some((f) => f.required || Object.hasOwn(f, 'default') || f.min !== null || f.max !== null)) return null;
  for (const key of out.keys()) {
    const labels = byKey.get(key).options.map((/** @type {any} */ o) => o.label);
    // the card's answers come back trimmed: a label must be the words it reads as
    if (new Set(labels).size !== labels.length || labels.some((l) => !l || l.trim() !== l || SENTINELS.has(l))) return null;
  }
  return out;
}

/**
 * The form's questions as the question card reads them, or null when the form asks for anything but choices (a real form keeps the form card).
 * @param {{ fields: any[] }} form
 * @returns {{ id: string, question: string, header: string | null, options: { label: string, description?: string }[], multiSelect: boolean, isOther: boolean, isSecret: boolean }[] | null}
 */
export function formAsked(form) {
  const pairs = companions(form);
  if (!pairs) return null;
  return [...pairs].map(([key, other]) => {
    const f = form.fields.find((x) => x.key === key);
    const description = f.description?.trim() ?? '';
    const title = f.title.trim();
    return {
      id: key,
      question: description || title || key,
      header: description && title && title !== key ? title : null,
      options: f.options.map((/** @type {any} */ o) => ({
        label: o.label,
        ...(o.description?.trim() ? { description: o.description } : {}),
      })),
      multiSelect: f.type === 'array',
      isOther: Boolean(other),
      isSecret: false,
    };
  });
}

/**
 * The question card's answer to a form read by formAsked, as the form's own answer: picked labels become their option values, words of the person's own go in the choice's text field, a skipped question is left out and a dismissed card declines.
 * @param {{ fields: any[] }} form
 * @param {{ action?: string, content?: unknown }} answer the card's answer (`content.answers` by question id) or a decline/cancel
 * @returns {{ action: 'accept' | 'decline' | 'cancel', content?: Record<string, string | string[]> }}
 */
export function formAskedAnswer(form, answer) {
  if (answer?.action === 'decline' || answer?.action === 'cancel') return { action: answer.action };
  const pairs = companions(form);
  const given = /** @type {any} */ (answer?.content)?.answers;
  if (answer?.action !== 'accept' || !pairs || !given || typeof given !== 'object') throw new Error('Not an answer to these questions');
  /** @type {Record<string, string | string[]>} */
  const content = Object.create(null);
  let dismissed = 0;
  for (const [key, other] of pairs) {
    const f = form.fields.find((x) => x.key === key);
    const list = Object.hasOwn(given, key) && Array.isArray(given[key]?.answers) ? given[key].answers : [];
    const words = list.filter((/** @type {unknown} */ a) => typeof a === 'string' && a.trim()).map((/** @type {string} */ a) => a.trim());
    if (words.includes(DISMISSED_ANSWER)) dismissed++;
    if (!words.length || words.includes(NO_PREFERENCE) || words.includes(DISMISSED_ANSWER)) continue;
    /** @type {string[]} */
    const values = [];
    /** @type {string[]} */
    const typed = [];
    for (const w of words) {
      const option = f.options.find((/** @type {any} */ o) => o.label === w);
      if (option) values.push(option.value);
      else if (w !== OTHER_UNTYPED) typed.push(w);
    }
    if (f.type === 'array') {
      if (values.length) content[key] = [...new Set(values)];
    } else if (values.length) content[key] = values[0];
    if (other && typed.length) content[other.key] = typed.join(', ');
  }
  return dismissed ? { action: 'decline' } : { action: 'accept', content };
}
