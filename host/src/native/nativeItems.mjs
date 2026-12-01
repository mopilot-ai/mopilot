// The caps of a page of a native session's transcript (#5576, Phase 4, `host.native.read`), whose items are the finished items a Host chat keeps (`{ t: 'user' | 'assistant', turnId, text }` and a tool call's `{ t: 'event', family: 'acp', event }`, folded by shared/host/fold.mjs in each family's reader): every text bounded so one long message cannot make a page of megabytes, and the failures a reader tells the read.
/** The most items one page holds (and the default), and about the most bytes of them. */
export const NATIVE_READ_LIMIT = 100;
export const NATIVE_READ_BYTES = 256 * 1024;
/** The longest text one item keeps; the rest is said to be cut. */
export const ITEM_TEXT_MAX = 32_000;

/** A text cut to ITEM_TEXT_MAX, saying how much is not shown. @param {string} text */
export const clipText = (text) =>
  text.length > ITEM_TEXT_MAX ? `${text.slice(0, ITEM_TEXT_MAX)}\n[${text.length - ITEM_TEXT_MAX} more characters not shown]` : text;

/** A page's items as a client is sent them: each text bounded. @param {any[]} items */
export const finishItems = (items) => items.map((x) => (typeof x.text === 'string' ? { ...x, text: clipText(x.text) } : x));

/** What a page's cursor or a reader's failure says to the read (host/src/nativeRead.mjs maps it to a refusal). @param {string} message @param {'bad_cursor' | 'gone'} reason */
export const readFailure = (message, reason) => Object.assign(new Error(message), reason === 'bad_cursor' ? { code: reason } : { reason });
