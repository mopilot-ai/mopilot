// The chat views in sight: which one a request about a chat means (find), and which chat a page shows that is not a chat's own.

const inSight = () =>
  // a view hidden behind another (the side pane in full view, a page without one) is not where a person looks
  [...document.querySelectorAll<HTMLElement>('.thread-view[data-thread-id]')].filter((view) => !view.closest('[hidden]'));

/** The view that answers a request about `threadId`: the one with the focus, else the first in sight. */
export function chatViewFor(threadId: string): HTMLElement | null {
  const views = inSight().filter((view) => view.dataset.threadId === threadId);
  const focused = document.activeElement?.closest<HTMLElement>('.thread-view');
  return views.find((view) => view === focused) ?? views[0] ?? null;
}

/** The first chat in sight, for a page that shows one without being its route: a bot's home chat, MoMo's. */
export const chatOnPage = (): string | null => inSight()[0]?.dataset.threadId ?? null;

/** Asks the view of `chatId`, or of the chat the page shows, to open its find bar (ChatFind.tsx, TerminalChat.tsx). */
export function findInChat(chatId: string | null) {
  const threadId = chatId ?? chatOnPage();
  return threadId !== null && window.dispatchEvent(new CustomEvent('find-in-chat', { detail: { threadId } }));
}
