// Where each quote a Reply made came from (flag `chat.replyToMessage`), kept on this Mac per chat and never in the words the agent reads: a sent quote jumps to that message by its id, also when another message says the same.

/** `words`: the quote as the sent message reads back; `source`: the navigation entry quoted; `after`: the last entries when Reply was pressed, newest first. */
export type QuoteSource = { words: string; source: string; after: string[] };

const KEY = 'mopilot.quoteSources';
const MAX_PER_CHAT = 100;
const MAX_CHATS = 200;

/** What this window last saved: what is read while storage holds nothing readable. */
let held: Record<string, QuoteSource[]> = {};

const isSource = (r: QuoteSource) => typeof r?.words === 'string' && typeof r.source === 'string' && Array.isArray(r.after);

function read(): Record<string, QuoteSource[]> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') return saved;
  } catch (e) {
    console.warn('Could not read where quotes came from', e);
  }
  return held;
}

const listOf = (all: Record<string, QuoteSource[]>, chatId: string) => (Array.isArray(all[chatId]) ? all[chatId].filter(isSource) : []);

export function rememberQuoteSource(chatId: string, record: QuoteSource) {
  const all = read();
  const list = [...listOf(all, chatId), record].slice(-MAX_PER_CHAT);
  const { [chatId]: _old, ...others } = all;
  // the chats replied in longest ago go first
  held = Object.fromEntries([...Object.entries(others), [chatId, list]].slice(-MAX_CHATS));
  try {
    localStorage.setItem(KEY, JSON.stringify(held));
  } catch (e) {
    // storage full or blocked: the sources still hold for this window
    console.warn('Could not save where a quote came from', e);
  }
}

/**
 * The entry `words`, quoted in the message of entry `from`, was recorded as taken from, or null with no record of it. `ids` are the
 * loaded entries, oldest first. The record that counts is the newest made before that message was sent.
 */
export function recordedSource(chatId: string, words: string, ids: string[], from: string): string | null {
  const at = ids.indexOf(from);
  const records = listOf(read(), chatId);
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.words !== words) continue;
    const boundary = [...record.after, record.source].map((id) => ids.indexOf(id)).find((index) => index >= 0) ?? -1;
    if (boundary < at) return record.source;
  }
  return null;
}
