// One shared, identity-memoized sidebar family index, so a row's selector costs a lookup instead of a rebuild per store write.
import type { OrchestrationView } from '../../shared/orchestration';
import { byActivity, byCreated, withChatRewinds } from './chatActivity';
import { isOwnChat } from './botChats';
import { sidebarFamilies } from './sidebarFamilies';

type Families = ReturnType<typeof sidebarFamilies>;
/** A chat row the index can order by activity (the default) or by the date it was created. */
type ChatRow = Parameters<typeof byActivity>[0] & Parameters<typeof byCreated>[0];
/** `listed` keeps the stored chat order; the others sort it. */
export type FamilyOrder = 'listed' | 'activity' | 'created';
type Entry = {
  view: OrchestrationView;
  order: readonly string[];
  threads: Record<string, ChatRow>;
  momo: unknown;
  bot: unknown;
  rewoundAt?: Record<string, number>;
  absent?: ReadonlySet<string>;
  value: Families;
};

const cache: Partial<Record<string, Entry>> = {};
/** How many times the index was rebuilt; tests assert it does not grow with unrelated store writes. */
export const familyBuilds = { count: 0 };

/**
 * Families of the listed chats that belong to no assistant (MoMo or a bot). Recomputed only when one of its inputs
 * changes identity; `orderBy` sorts a copy by last activity or date created, while `listed` keeps the stored order.
 * Every row shares the result. `absent` are the chats the sidebar's lists leave out (listedChats.ts).
 */
export function familiesOf(
  view: OrchestrationView,
  order: readonly string[],
  threads: Record<string, ChatRow>,
  momoChats: Readonly<Record<string, string>> | undefined,
  botChats: Readonly<Record<string, string>> | undefined,
  orderBy: FamilyOrder,
  rewoundAt?: Record<string, number>,
  absent?: ReadonlySet<string>,
): Families {
  // Only the activity order reads rewinds; a created order ignores them.
  const activity = orderBy === 'activity' ? rewoundAt : undefined;
  // the sidebar's lists and other readers keep an entry each, so neither rebuilds the other's
  const key = `${activity ? 'activity:rewinds' : orderBy}${absent ? ':listed' : ''}`;
  const hit = cache[key];
  if (
    hit &&
    hit.view === view &&
    hit.order === order &&
    hit.threads === threads &&
    hit.momo === momoChats &&
    hit.bot === botChats &&
    hit.rewoundAt === activity &&
    hit.absent === absent
  )
    return hit.value;
  const ids = order.filter((id) => !!threads[id] && !isOwnChat(momoChats, botChats, id) && !absent?.has(id));
  if (orderBy !== 'listed') {
    const rows = withChatRewinds(threads, activity);
    ids.sort(orderBy === 'created' ? (a, b) => byCreated(rows[a], rows[b]) : (a, b) => byActivity(rows[a], rows[b]));
  }
  familyBuilds.count += 1;
  const value = sidebarFamilies(view, ids);
  cache[key] = { view, order, threads, momo: momoChats, bot: botChats, rewoundAt: activity, absent, value };
  return value;
}
