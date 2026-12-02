// Draft ownership survives chat navigation and only clears the exact text accepted by the computer.
import { withQuote } from '../replyContext';
import { splitDraft } from './quoteChips';

export type Drafts = Record<string, string>;
export const draftKey = (account: string | undefined, pair: string | null, chat: string) => JSON.stringify([account, pair, chat]);
export const writeDraft = (drafts: Drafts, key: string, text: string): Drafts => ({ ...drafts, [key]: text });
export const clearAcceptedDraft = (drafts: Drafts, key: string, text: string): Drafts =>
  drafts[key] === text ? writeDraft(drafts, key, '') : drafts;

/** How long after a send the text field may still report the sent words: a marked composition (pinyin, kana) is committed when the field loses focus, which reports its text as a change after the draft was emptied (#5689). The commit follows the tap on Send at once (the keyboard is on its way down, so no new key can have been pressed); the window is as short as that allows, because a report cannot be told from a key pressed for the same character, and one typed inside it (sent `y`, `y` again within this time) would be dropped. */
export const ECHO_MS = 300;
/** Words as the keyboard reports them: a pinyin syllable break (U+2006) or a space is not a difference. */
const flat = (text: string) => text.replace(/\s+/gu, '');

/** One draft as the screens that edit it see it: read and written without the app root holding the text, so a key typed re-renders only what shows it. */
export type DraftHandle = {
  get: () => string;
  set: (text: string) => void;
  /** What the text field itself reports as changed: as `set`, except the keyboard's late report of the words just sent (see `clear`) is dropped. Anything put in the draft by the app (a restored message, a pick, a paste) goes through `set` and is never dropped. */
  typed: (text: string) => void;
  /** Empties the draft only if it still holds `expected` (what the computer accepted): words typed since stay. */
  clear: (expected: string) => void;
  /** Called after every change to this draft; returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
  /** Asks the composer to take the keyboard (an Ask put words in it); `focusTick` counts the asks, and `subscribe` is called for each. Absent in a handle that has no composer to ask. */
  focus?: () => void;
  focusTick?: () => number;
};

/** The drafts of every chat, kept for the app's lifetime outside the React tree: a handle per key, stable, so a screen that gets one as a prop is not re-rendered by a key typed anywhere. */
export function createDraftStore() {
  let drafts: Drafts = {};
  const listeners = new Map<string, Set<() => void>>();
  const handles = new Map<string, DraftHandle>();
  const ticks = new Map<string, number>();
  // the text a send just took back, per key: what the field reports as those words, soon after, is the keyboard committing them, not new typing
  const echoes = new Map<string, { text: string; at: number }>();
  const changed = (key: string) => {
    for (const listener of [...(listeners.get(key) ?? [])]) listener();
  };
  return {
    of(key: string): DraftHandle {
      const set = (text: string) => {
        echoes.delete(key);
        if ((drafts[key] ?? '') === text) return;
        drafts = writeDraft(drafts, key, text);
        changed(key);
      };
      let handle = handles.get(key);
      if (!handle) {
        handle = {
          get: () => drafts[key] ?? '',
          set,
          typed(text) {
            const echo = echoes.get(key);
            // every report of the sent words in the window is the same commit, however many arrive; the first other words end it
            if (echo && Date.now() - echo.at < ECHO_MS && echo.text === flat(text)) return;
            set(text);
          },
          clear(expected) {
            const next = clearAcceptedDraft(drafts, key, expected);
            if (next === drafts) return;
            drafts = next;
            // the field holds only what is typed under the Ask quotes
            echoes.set(key, { text: flat(splitDraft(expected).typed), at: Date.now() });
            changed(key);
          },
          focus() {
            ticks.set(key, (ticks.get(key) ?? 0) + 1);
            changed(key);
          },
          focusTick: () => ticks.get(key) ?? 0,
          subscribe(listener) {
            const set = listeners.get(key) ?? new Set();
            listeners.set(key, set);
            set.add(listener);
            return () => void set.delete(listener);
          },
        };
        handles.set(key, handle);
      }
      return handle;
    },
  };
}

/** What a chat opened from another gets in its composer: the selected words quoted under what it already holds (a side chat asked for again is the same one), nothing for no words. */
export const startDraft = (handle: DraftHandle, selected?: string) => {
  if (selected) handle.set(withQuote(handle.get(), selected));
};
