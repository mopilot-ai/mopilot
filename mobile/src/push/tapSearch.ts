// A tap's search for the chat or channel ids on the computer it names, retried through a reconnect that is not this tap's own failure.
import type { MobileRuntime } from '../contracts';
import { ConnectionCancelled } from '../reconnect';

/** The pages of the chat list read for a tap, newest first, and the most it will read (10 pages of 50): a push for an older chat must still find it. */
const TAP_PAGE = 50;
const TAP_PAGES = 10;

/** Opens the computer for a tap. A connection that the app's own reconnect (the app just came back to the front) replaced is not a failure: the tap looks again, and goes on once that one is online. @param current whether this tap is still the latest */
export async function reach(runtime: MobileRuntime, pairId: string, current: () => boolean, retries = 2): Promise<void> {
  const s = runtime.snapshot();
  if (s.phase === 'online' && s.selectedPair === pairId) return;
  try {
    await runtime.connect(pairId);
  } catch (error) {
    if (!(error instanceof ConnectionCancelled) || retries === 0 || !current()) throw error;
    await reach(runtime, pairId, current, retries - 1);
  }
}

export async function chatIds(runtime: MobileRuntime, pairId: string, current: () => boolean, found: (ids: string[]) => boolean) {
  await reach(runtime, pairId, current);
  if (!current()) return [];
  const ids: string[] = [];
  for (let page = 0; page < TAP_PAGES; page++) {
    const result = (await runtime.request('chats.recent', { limit: TAP_PAGE, offset: page * TAP_PAGE })) as {
      chats?: Array<{ id?: unknown }>;
      more?: unknown;
    } | null;
    const read = (result?.chats ?? []).flatMap((c) => (typeof c.id === 'string' && !ids.includes(c.id) ? [c.id] : []));
    ids.push(...read);
    // the handle matched, the Mac has no more (or an older Mac that ignores the offset sent the same page again), or a newer tap took over: no further page is read
    if (found(ids) || result?.more !== true || !read.length || !current()) break;
  }
  return ids;
}

/** The ids of MoMo's open channels, read from the Mac the tap is for (none when it lists no channels or has them off). */
export async function channelIds(runtime: MobileRuntime, pairId: string, current: () => boolean) {
  await reach(runtime, pairId, current);
  if (!current()) return [];
  const list = (await runtime.request('momo.channels.list', {})) as { enabled?: unknown; channels?: Array<{ id?: unknown }> } | null;
  if (list?.enabled !== true) return [];
  return (list.channels ?? []).flatMap((c) => (typeof c.id === 'string' ? [c.id] : []));
}
