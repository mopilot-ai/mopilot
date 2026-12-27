// Tells main which chats have something in their message box in this window, at once and not after the draft's save delay: main's idle compaction never interrupts a person who is writing.
import { native } from './native';
import { ignoring } from './ignored';

/** Each mounted composer that holds something, by chat key (a chat id, or 'home' for the new-chat box). */
const filled = new Map<symbol, string>();
/** The chats whose saved draft in the store holds something: a box not on screen now (another chat's) still holds its words. */
const stored = new Set<string>();
let told: string | null = null;

/** Whether a draft has anything in it: words, files (audio and quotes are files), or goal mode. */
export const draftHolds = (d: { text: string; attachments: unknown[]; goal?: boolean } | undefined) =>
  !!d && (d.text.trim() !== '' || d.attachments.length > 0 || d.goal === true);

/** What main hears: the chats with something in a box now. A repeat of the last answer is not sent again. */
export function announceComposerActivity() {
  const chats = [...new Set([...filled.values(), ...stored])].sort();
  const key = JSON.stringify(chats);
  if (key === told) return;
  told = key;
  const failed = (error: unknown) => {
    // main did not hear it: say the answer again at the next change, and main treats this window as writing until then
    told = null;
    ignoring('tell main which message boxes hold something')(error);
  };
  try {
    Promise.resolve(native.speech.composerActive(chats)).catch(failed);
  } catch (error) {
    failed(error);
  }
}

/** This composer (`who`) holds something for `chat`, or no longer does. */
export function setComposerFilled(who: symbol, chat: string, on: boolean) {
  if (on) filled.set(who, chat);
  else filled.delete(who);
  announceComposerActivity();
}

/** The store's draft for `chat` changed (or came back from disk). */
export function setStoredDraft(chat: string, d: Parameters<typeof draftHolds>[0]) {
  if (draftHolds(d)) stored.add(chat);
  else stored.delete(chat);
  announceComposerActivity();
}

/** The drafts this window took back at boot: what they hold is said in one answer, which is also the window's first. */
export function restoreStoredDrafts(drafts: Record<string, Parameters<typeof draftHolds>[0]>) {
  stored.clear();
  for (const [chat, d] of Object.entries(drafts)) if (draftHolds(d)) stored.add(chat);
  told = null;
  announceComposerActivity();
}
