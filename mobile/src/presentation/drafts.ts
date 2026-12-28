// Draft ownership survives chat navigation, only takes back the text the computer accepted, and drops the keyboard's late report of it.
import { withQuote } from '../../../shared/quotedReply.mjs';
import type { DraftKeeper } from './keptDrafts';
import { splitDraft } from './quoteChips';

export type Drafts = Record<string, string>;
export const draftKey = (account: string | undefined, pair: string | null, chat: string) => JSON.stringify([account, pair, chat]);
export const writeDraft = (drafts: Drafts, key: string, text: string): Drafts => ({ ...drafts, [key]: text });
/** Words as the keyboard reports them: a pinyin syllable break (U+2006) or a space is not a difference. */
const flat = (text: string) => text.replace(/\s+/gu, '');
/** The keyboard may commit a marked composition into the draft before the send is accepted, which drops its syllable breaks (U+2006) and nothing else. */
const committed = (text: string) => text.replaceAll('\u2006', '');
export const clearAcceptedDraft = (drafts: Drafts, key: string, text: string): Drafts =>
  drafts[key] && committed(drafts[key]) === committed(text) ? writeDraft(drafts, key, '') : drafts;

/** One draft as the screens that edit it see it: read and written without the app root holding the text, so a key typed re-renders only what shows it. */
export type DraftHandle = {
  get: () => string;
  set: (text: string) => void;
  /** What the text field itself reports as changed: as `set`, except the keyboard's late report of the words just sent (see `clear`) is dropped. Anything put in the draft by the app (a restored message, a pick, a paste) goes through `set` and is never dropped. */
  typed: (text: string) => void;
  /** The field lost or took focus: whatever it had to commit has been reported, so what it reports from now on is typing. Every field that reports through `typed` calls this on blur and on focus. */
  fieldSettled: () => void;
  /** Empties the draft only if it still holds `expected` (what the computer accepted, committed or still marked): words typed since stay. */
  clear: (expected: string) => void;
  /** Called after every change to this draft; returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
  /** Asks the composer to take the keyboard (an Ask put words in it); `focusTick` counts the asks, and `subscribe` is called for each. Absent in a handle that has no composer to ask. */
  focus?: () => void;
  focusTick?: () => number;
};

/**
 * The drafts of every chat, outside the React tree: a handle per key, stable, so a screen that gets one as a prop is not re-rendered by a key typed anywhere.
 * With `kept` they outlive the app: every change is told to the device, and what it holds is put back once at start, only where nothing was typed, set or
 * cleared since. Without it, or when it cannot be opened, they live as long as the app does.
 */
export function createDraftStore(kept?: Promise<DraftKeeper | null>) {
  let drafts: Drafts = {};
  let keeper: DraftKeeper | null = null;
  // until the device was asked for what it holds
  let reading = !!kept;
  // the drafts that changed since the app started: the device's older words are not put over these
  const touched = new Set<string>();
  // words the app put in (a reply typed under a notification) before the device was read: its older words go above them, so it is told of them only then
  const under = new Set<string>();
  // drafts that went for good while the device was being read
  const gone: ((key: string) => boolean)[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const handles = new Map<string, DraftHandle>();
  const ticks = new Map<string, number>();
  // The words a send just took back, per key. A marked composition (pinyin, kana) is committed when the send dismisses the keyboard, and the field reports it as a change after the draft was emptied (#5689). That report precedes the blur, but by no fixed time (2.7 s was measured in a very long chat), so the wait ends on the field's own events and never on a clock.
  const echoes = new Map<string, string>();
  // the fields that have reported typing since they last took or lost focus: only they can still hold a composition to commit
  const composing = new Set<string>();
  const tell = (key: string) => {
    for (const listener of [...(listeners.get(key) ?? [])]) listener();
  };
  const changed = (key: string) => {
    touched.add(key);
    if (!under.has(key)) keeper?.changed(key, drafts[key]);
    tell(key);
  };
  async function readBack(found: DraftKeeper) {
    keeper = found;
    for (const key of touched) if (!under.has(key)) found.changed(key, drafts[key]);
    for (const which of gone) await found.drop(which);
    for (const [key, text] of await found.load()) {
      if (gone.some((which) => which(key)) || (touched.has(key) && !under.has(key))) continue;
      drafts = writeDraft(drafts, key, drafts[key] ? `${text}\n${drafts[key]}` : text);
      tell(key);
    }
  }
  void kept
    ?.then((found) => found && readBack(found))
    .catch(() => undefined)
    .then(() => {
      reading = false;
      const joined = [...under];
      under.clear();
      joined.forEach(changed);
    });
  return {
    /** Adds words on their own line under what the draft holds, also under what the device still has of it. */
    add(key: string, words: string) {
      if (reading && !touched.has(key)) under.add(key);
      drafts = writeDraft(drafts, key, drafts[key] ? `${drafts[key]}\n${words}` : words);
      changed(key);
    },
    /** The account left this phone (every draft), or a computer was removed (`which`): these go, here and on the device, and none is put back. */
    async forget(which: (key: string) => boolean = () => true) {
      if (reading) gone.push(which);
      for (const key of Object.keys(drafts).filter((key) => drafts[key] && which(key))) {
        drafts = writeDraft(drafts, key, '');
        changed(key);
      }
      // one that is still being opened is told as it opens
      await keeper?.drop(which);
    },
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
            // every report of the sent words before the field settles is the same commit, however many arrive; the first other words end the wait
            if (echoes.get(key) === flat(text)) return;
            composing.add(key);
            set(text);
          },
          fieldSettled() {
            composing.delete(key);
            echoes.delete(key);
          },
          clear(expected) {
            const next = clearAcceptedDraft(drafts, key, expected);
            if (next === drafts) return;
            drafts = next;
            // the field holds only what is typed under the Ask quotes
            if (composing.has(key)) echoes.set(key, flat(splitDraft(expected).typed));
            changed(key);
          },
          focus() {
            ticks.set(key, (ticks.get(key) ?? 0) + 1);
            tell(key);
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
