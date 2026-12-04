// Who a bot is (SOUL.md) and how it starts: the starter file the owner replaces, its first paragraph as the bot's description, the slug a home folder is named by, and the first-run message that makes the bot speak first.

/** The longest a bot's name may be; a sidebar row and a chat title both show it. */
export const NAME_MAX = 60;
/** The longest a purpose may be: one sentence, shown under the name. */
export const PURPOSE_MAX = 240;

/** A safe folder name for a bot: lower-case words joined by hyphens, and never empty. */
export function slugOf(name) {
  const slug = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'bot';
}

/** A name as the app saves it: trimmed, single-spaced and bounded. Throws on an empty one. */
export function cleanName(name) {
  const text = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) throw new Error('A bot needs a name.');
  if (text.length > NAME_MAX) throw new Error(`A bot's name is at most ${NAME_MAX} characters.`);
  return text;
}

/** A purpose as the app saves it: trimmed and bounded (empty is allowed). */
export function cleanPurpose(purpose) {
  return String(purpose ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PURPOSE_MAX);
}

/** SOUL.md as a new bot starts it: a heading and one line the owner replaces. */
export function starterSoul(name) {
  return `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.\n`;
}

const STARTER_LINE = /^Describe .+ here: what it is for, how it talks, and what it must never do\.$/;

/** The first paragraph of SOUL.md that is not a heading, or null while it is empty or still the starter line. */
export function soulDescription(soul) {
  const paragraphs = String(soul ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
  const first = paragraphs.find((p) => !p.startsWith('#'));
  return first && !STARTER_LINE.test(first) ? first : null;
}

/** MEMORY.md as a new bot starts it. */
export function starterMemory() {
  return '# Memory\n\nOne line per fact, newest first. Longer notes go in memory/<topic>.md.\n';
}

/**
 * What a new bot is sent so it speaks first: it greets in one short sentence ending in its first question, does no
 * work yet, and writes SOUL.md from what the owner answers. The app, not the model, made this message.
 * @param {{ name: string, purpose?: string }} bot
 */
export function firstRunText({ name, purpose = '' }) {
  return [
    `[MoPilot: ${name} was just created. You are in your first run.]`,
    '',
    purpose ? `Your purpose, as your owner wrote it: ${purpose}` : 'Your owner has not written a purpose yet.',
    '',
    'Reply with one short sentence: a greeting that ends with your first question, in your own words for your job. Do not restate your name, your purpose or who set you up. Nothing else: no list of what you can do, no ideas, no choices.',
    '',
    'When your owner answers, work from what they said. If you cannot tell where to look, ask that one question. Otherwise do one small real piece of the work now and show the result in a few lines.',
    '',
    'Then write SOUL.md from what you know with bot_soul_update: what you are for in one sentence first, then "## How I work" with where you look and where you report. Keep any "## Never" section as it is. Tell your owner in one line what you saved and that they can change it by telling you.',
  ].join('\n');
}
