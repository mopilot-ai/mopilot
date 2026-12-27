// "Send and go to the next chat" / "Send and start a new chat": once a composer's send went out, where the window goes next, by the order Next chat needing attention uses.
import type { AppState } from '../store/state';

/** The window event a composer sends once its message went out: `{ from: the chat (null: a new chat), to: 'next' | 'new' }`. */
export const SENT_GO = 'composer-sent-go';

/** The first chat in sidebar order that has unread output or waits on the user, other than `except` (the chat just sent from). */
export const nextAttention = (ids: string[], s: Pick<AppState, 'unread' | 'pending'>, except: string | null = null) =>
  ids.find((x) => x !== except && (s.unread[x] || s.pending.some((p) => p.threadId === x)));

/** Where the window goes after a send. `open` starts a new chat; `say` tells the user when no other chat needs attention. */
export function onSentGo(
  ids: () => string[],
  state: () => Pick<AppState, 'unread' | 'pending'>,
  go: { open: (chatId: string) => void; startNew: () => void; say: (text: string) => void },
) {
  const receive = (event: Event) => {
    const { from, to } = (event as CustomEvent<{ from: string | null; to: 'next' | 'new' }>).detail;
    if (to === 'new') return go.startNew();
    const next = nextAttention(ids(), state(), from);
    if (next) go.open(next);
    else go.say('No other chat needs attention.');
  };
  window.addEventListener(SENT_GO, receive);
  return () => window.removeEventListener(SENT_GO, receive);
}

/** `onSentGo` with the window's own pieces: a chat opens through `navigate`, a new chat through `startNew`. */
export const sentGoFor = (
  ids: () => string[],
  state: () => Pick<AppState, 'unread' | 'pending'>,
  navigate: (to: { name: 'thread'; id: string }) => void,
  startNew: () => void,
  say: (text: string) => void,
) => onSentGo(ids, state, { open: (id) => navigate({ name: 'thread', id }), startNew, say });
