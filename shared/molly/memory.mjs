// MEMORY.md: one fact per line, dated when the bot writes it, the first lines a chat loads, and the two edits the app makes for the owner: forget a line, and put back one removed any other way.

/** The lines of MEMORY.md a bot's turn loads; the rest stays on disk for the bot to read. */
export const MEMORY_LINE_CAP = 200;
/** How many history entries one bot keeps. */
export const MEMORY_HISTORY_MAX = 200;
/** Where a fact came from follows this separator, so the owner can see it and the bot never mistakes it for words. */
export const SOURCE_SEPARATOR = ' · from: ';

const NOT_A_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:-]+$)/;
const FACT_LINE = /^(\s*[-*]\s+)(.*)$/;
const DATED = /^(\d{4}-\d{2}-\d{2})(?:\s*[:\u2013\u2014-]\s*|\s+)(.*)$/;

/** A fact line's date and words, or null when the line is not a fact (a heading, table, comment or rule). */
export function factOf(raw) {
  const line = String(raw ?? '');
  const plain = line.trim();
  if (!plain || NOT_A_FACT.test(plain)) return null;
  if (plain === 'One line per fact, newest first. Longer notes go in memory/<topic>.md.') return null;
  const listed = FACT_LINE.exec(line);
  const body = (listed ? listed[2] : plain).trim();
  const dated = DATED.exec(body);
  const words = dated ? dated[2].trim() : body;
  const sourceAt = words.indexOf(SOURCE_SEPARATOR);
  const text = sourceAt >= 0 ? words.slice(0, sourceAt).trim() : words;
  const source = sourceAt >= 0 ? words.slice(sourceAt + SOURCE_SEPARATOR.length).trim() : null;
  return {
    line: listed ? listed[1] : '',
    date: dated ? dated[1] : null,
    text,
    ...(source ? { source } : {}),
  };
}

/** Every fact in MEMORY.md, in file order. */
export function factsOf(memory) {
  return String(memory ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(factOf)
    .filter(Boolean);
}

/** The lines a bot's turn loads, and how many past the cap stay on disk. */
export function loadedMemory(memory, cap = MEMORY_LINE_CAP) {
  const trimmed = String(memory ?? '').trimEnd();
  if (!trimmed) return { text: '', omitted: 0 };
  const lines = trimmed.split('\n');
  return { text: lines.slice(0, cap).join('\n'), omitted: Math.max(0, lines.length - cap) };
}

/** A date as MEMORY.md writes it. */
export function dateOf(now) {
  return new Date(now).toISOString().slice(0, 10);
}

/** A new fact line, dated, for the end of MEMORY.md. */
export function factLine(text, now = Date.now()) {
  const words = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) throw new Error('A memory fact needs words.');
  return `- ${dateOf(now)} ${words}`;
}

/**
 * MEMORY.md with the line holding `fact` removed, matched by its words (case-insensitive, the date and source
 * ignored): the line that says just that, else the first that contains it. Reports which line it was so an undo can put it back exactly.
 * @returns {{ text: string, removed: string | null, index: number }}
 */
export function forgetFact(memory, fact) {
  const wanted = String(fact ?? '')
    .toLowerCase()
    .trim();
  const lines = String(memory ?? '').split('\n');
  if (!wanted) return { text: lines.join('\n'), removed: null, index: -1 };
  const said = lines.map((line) => factOf(line)?.text.toLowerCase());
  const exact = said.indexOf(wanted);
  const index = exact >= 0 ? exact : said.findIndex((text) => text?.includes(wanted));
  if (index < 0) return { text: lines.join('\n'), removed: null, index: -1 };
  const removed = lines[index];
  lines.splice(index, 1);
  return { text: lines.join('\n'), removed, index };
}

/** MEMORY.md with `line` put back where it was (or after the last fact when that place is gone). */
export function putBackFact(memory, line, index = -1) {
  const lines = String(memory ?? '').split('\n');
  if (lines.includes(line)) return lines.join('\n');
  const at = Number.isSafeInteger(index) && index >= 0 && index <= lines.length ? index : lastFactLine(lines) + 1;
  lines.splice(at, 0, line);
  return lines.join('\n');
}

function lastFactLine(lines) {
  for (let i = lines.length - 1; i >= 0; i--) if (factOf(lines[i])) return i;
  return lines.length - 1;
}

/**
 * Lines that were in the last copy but are gone now, one for one: what the app puts back when a bot removed them any
 * other way than bot_memory_forget. A line still present somewhere is not missing.
 */
export function missingFacts(before, after) {
  const now = new Set(
    String(after ?? '')
      .split('\n')
      .map((l) => l.trim()),
  );
  return String(before ?? '')
    .split('\n')
    .filter((line) => {
      const f = factOf(line);
      return f && !now.has(line.trim());
    });
}
