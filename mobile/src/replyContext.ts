// Reply to a selection (#4837): the words a person selected in a reply, put into the chat's composer as a quote (shared/quotedReply.mjs, the Mac's too), and the context that hands that to the replies on screen.
import { createContext } from 'react';

export { QUOTE_MAX, quoteOf, withQuote } from '../../shared/quotedReply.mjs';

/** Takes the selected words into the chat's composer; null where the chat has no composer (a closed chat), so no reply action is offered. */
export const ReplyContext = createContext<((selected: string) => void) | null>(null);
