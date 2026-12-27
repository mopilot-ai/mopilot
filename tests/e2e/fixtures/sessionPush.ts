// Pushes a session state into the window as main publishes it, for a state no fake agent can produce (a release that failed, a lost Chrome link, tasks).
import type { Harness } from './app';

/** The rev last pushed to each chat: main stays behind it, so the next push goes on from here. */
const pushed = new Map<string, number>();

/** Sends `patch` for the chat that is on screen. The chat must be idle: main's next own change is older and ignored. */
export async function pushSession(h: Pick<Harness, 'app' | 'page'>, chatId: string, patch: Record<string, unknown>) {
  const main = await h.page.evaluate(async (id) => (await (window as any).native.session.snapshot(id)).rev as number, chatId);
  const rev = Math.max(main, pushed.get(chatId) ?? 0) + 1;
  pushed.set(chatId, rev);
  await h.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('session:patch', p), {
    chatId,
    rev,
    patch,
  });
}
