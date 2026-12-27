// Leaving the account on this phone: the push registration and the session end, and everything the phone kept for the account goes (drafts, rows, machines, folders, start picks, lists, MoMo's memory); and what goes with one computer when it is removed.
import type { MobileRuntime } from './contracts';
import { forgetTexts } from './presentation/growingParse';
import { forgetPairRows, forgetRows } from './presentation/threadCache';
import { forgetMachines } from './remote/knownMachines';
import { forgetFolders } from './remote/lastFolders';
import { forgetMacFolders } from './remote/useMacFolder';
import { forgetCardAnswers } from './cardAnswers';
import { forgetPicks } from './remote/lastPicks';
import { forgetMessageImages } from './remote/messageImage';

type Clearable = { clear: () => Promise<unknown> };
type Drafts = { forget: (which?: (key: string) => boolean) => Promise<unknown> };
type Prunable = { prune: (keep: (key: string) => boolean) => Promise<unknown> };

/** A computer was removed: its saved chats go with it, and what was typed in them. (Every key is a JSON list whose second entry is the computer.) */
export async function forgetComputer(pairId: string, o: { drafts: Drafts; caches: readonly (Prunable | null | undefined)[] }) {
  const theirs = (key: string) => (JSON.parse(key) as string[])[1] === pairId;
  forgetPairRows(pairId);
  forgetTexts();
  await o.drafts.forget(theirs).catch(() => undefined);
  for (const cache of o.caches) await cache?.prune((key) => !theirs(key)).catch(() => undefined);
}

/** The rows the home the phone composes itself keeps on the device, every account's (loaded when needed, so the screens do not load the database). */
export const phoneHomeRows: Clearable = { clear: async () => (await import('./platform/momoPhoneHome')).forgetPhoneHome() };

export async function leaveAccount(o: {
  push?: { signOut: () => Promise<unknown> };
  runtime: Pick<MobileRuntime, 'signOut'>;
  /** What was typed and not sent. */
  drafts?: Drafts;
  rowCache?: Clearable | null;
  listCache?: Clearable | null;
  pictureCache?: Clearable | null;
  momoCache?: Promise<Clearable | null> | null;
  /** What the phone kept of MoMo's home composed on its own (every account's row). */
  phoneHome?: Clearable | null;
}) {
  await (o.push ? o.push.signOut() : o.runtime.signOut());
  forgetRows();
  forgetTexts();
  forgetMachines();
  forgetFolders();
  forgetMacFolders();
  forgetCardAnswers();
  forgetPicks();
  forgetMessageImages();
  await o.drafts?.forget().catch(() => undefined);
  await o.rowCache?.clear().catch(() => undefined);
  await o.listCache?.clear().catch(() => undefined);
  await o.pictureCache?.clear().catch(() => undefined);
  await (await o.momoCache)?.clear();
  await o.phoneHome?.clear();
}
