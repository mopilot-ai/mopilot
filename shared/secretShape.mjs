// What looks like a pasted API key, what a saved secret may be called, and the line that tells an agent where one is kept.
// Pure: the composer, the request_secret tool and the handoff share it.

/** A paste longer than this is a document, not a key. */
const MAX_PASTE = 512;

/** [prefix, the name offered]; public keys (Stripe's pk_, ids such as AKIA) are left out on purpose. */
const VENDORS = [
  ['sk-ant-', 'ANTHROPIC_API_KEY'],
  ['sk-proj-', 'OPENAI_API_KEY'],
  ['sk-svcacct-', 'OPENAI_API_KEY'],
  ['sk-admin-', 'OPENAI_ADMIN_KEY'],
  ['sk_live_', 'STRIPE_SECRET_KEY'],
  ['sk_test_', 'STRIPE_SECRET_KEY'],
  ['rk_live_', 'STRIPE_RESTRICTED_KEY'],
  ['rk_test_', 'STRIPE_RESTRICTED_KEY'],
  ['whsec_', 'STRIPE_WEBHOOK_SECRET'],
  ['sk-', 'OPENAI_API_KEY'],
  ['AIza', 'GOOGLE_API_KEY'],
  ['gsk_', 'GROQ_API_KEY'],
  ['xai-', 'XAI_API_KEY'],
  ['hf_', 'HF_TOKEN'],
  ['npm_', 'NPM_TOKEN'],
  ['lin_api_', 'LINEAR_API_KEY'],
  ['SG.', 'SENDGRID_API_KEY'],
  ['xoxb-', 'SLACK_BOT_TOKEN'],
  ['xoxp-', 'SLACK_USER_TOKEN'],
  ['xapp-', 'SLACK_APP_TOKEN'],
  ['ghp_', 'GITHUB_TOKEN'],
  ['gho_', 'GITHUB_TOKEN'],
  ['ghu_', 'GITHUB_TOKEN'],
  ['ghs_', 'GITHUB_TOKEN'],
  ['github_pat_', 'GITHUB_TOKEN'],
  ['glpat-', 'GITLAB_TOKEN'],
  ['pplx-', 'PERPLEXITY_API_KEY'],
  ['tvly-', 'TAVILY_API_KEY'],
  ['r8_', 'REPLICATE_API_TOKEN'],
];

/** Names a build puts into the client, so their values are public. */
const PUBLIC_NAME = /^(?:NEXT_PUBLIC_|NUXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_|EXPO_PUBLIC_|GATSBY_)/;

const ASSIGNMENT = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/** A key's body is long, varied and not a word: a placeholder (sk-xxxx) or a slug is not one. */
const random = (/** @type {string} */ body) =>
  body.length >= 16 && /^[A-Za-z0-9._-]+$/.test(body) && new Set(body).size >= 10 && /[0-9]/.test(body) && /[A-Za-z]/.test(body);

/**
 * The key a paste is, or null: a known vendor prefix with a random-looking body, with or without NAME= before it.
 * @param {string} paste
 * @returns {{ name: string, value: string } | null}
 */
export function detectSecret(paste) {
  if (paste.length > MAX_PASTE) return null;
  let value = paste.trim();
  let named = '';
  const assigned = ASSIGNMENT.exec(value);
  if (assigned) [, named, value] = assigned;
  if (PUBLIC_NAME.test(named)) return null;
  value = value.replace(/^(["'])(.*)\1$/, '$2');
  const vendor = VENDORS.find(([prefix]) => value.startsWith(prefix));
  if (!vendor || !random(value.slice(vendor[0].length))) return null;
  return { name: named || vendor[1], value };
}

/** A name as it may be saved: letters, digits and _, at most 64. */
export const secretName = (/** @type {string} */ name) =>
  String(name)
    .replace(/[^A-Za-z0-9_]/g, '_')
    .slice(0, 64);

/** From these lengths on a value can be told from ordinary text: a word (letters of one case) or a number needs to be longer. */
const TOLD = 8;
const TOLD_PLAIN = 16;

/** Whether a value is looked for in output. Any other is kept in its file all the same, and stands in output as it is. */
export const canHide = (/** @type {string} */ value) => {
  const word = /^\p{L}+$/u.test(value) && (value === value.toLowerCase() || value === value.toUpperCase());
  return value.length >= (word || /^\p{Nd}+$/u.test(value) ? TOLD_PLAIN : TOLD);
};

const NOTE = 'Saved secret ';

/**
 * What an agent is told in place of the values: each name and file, never a value.
 * @param {{ name: string, path: string }[]} saved
 */
export const secretNote = (saved) =>
  saved
    .map(
      (s) => `${NOTE}${s.name} is in the file "${s.path}". Read it inside a command, for example $(cat "${s.path}"), and never print it.`,
    )
    .join('\n');

/** One line of secretNote, in plain text or in JSON; its group is the name. */
const LINE = String.raw`Saved secret ([A-Za-z0-9_]+) is in the file \\?"[^"\n]*"\. Read it inside a command, for example \$\(cat \\?"[^"\n]*"\), and never print it\.`;
// wherever it stands: a handoff quotes and indents what the person wrote, and a tool answers in JSON
const NOTE_LINE = new RegExp(`${LINE}(?:\\n|\\\\n)?`, 'g');
const GIVEN = new RegExp(`(?:\\n\\n)?${LINE}(?:\\n${LINE})*`, 'g');

/**
 * What a message gave its agent with secretNote: the names, and the message without those lines, which are the agent's and not
 * the person's words. Null for a message that gave none.
 * @param {string} text
 * @returns {{ names: string[], text: string } | null}
 */
export function givenSecrets(text) {
  if (!text.includes(NOTE)) return null;
  const names = [...text.matchAll(NOTE_LINE)].map((m) => m[1]);
  return names.length ? { names, text: text.replace(GIVEN, '') } : null;
}

/** The way to a saved secret's file, or to its chat's folder. In JSON a Windows path has two separators. */
const FILE_PATH = /(secrets[\\/]+files[\\/]+)[0-9a-f]{24}(?![0-9a-f])(?:[\\/]+[A-Za-z0-9_]+)?/g;
/** What a message that only handed a secret over reads as. */
const HANDED = '(The user gave a saved secret here.)';

/**
 * `v` (a chat's turns, or a text made of one) as another agent, chat or computer is handed it: no line that gives a secret, and
 * the way to no file. It is the one place that takes them out, and runs before anything is cut short, or half a path would be left.
 * @template T @param {T} v @returns {T}
 */
export function handedOver(v) {
  if (typeof v === 'string') {
    const kept = v.replace(NOTE_LINE, '');
    return /** @type {any} */ ((kept === v ? v : kept.trimEnd() || HANDED).replace(FILE_PATH, '$1(hidden)'));
  }
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return /** @type {any} */ (v.map(handedOver));
  return /** @type {any} */ (Object.fromEntries(Object.entries(v).map(([key, x]) => [key, handedOver(x)])));
}

/**
 * A pasted value as it is kept: line breaks as \n, none around a value of one line, and exactly one after a value of several,
 * which ssh and openssl want.
 */
export const wholeSecret = (/** @type {string} */ text) => {
  const value = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  return value.includes('\n') ? `${value}\n` : value;
};
