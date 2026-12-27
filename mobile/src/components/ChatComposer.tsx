// The chat's composer with everything that reads what is typed: the field, the / and @ menus, the Send button's state and the voice's text; it holds the draft, so a key typed re-renders this and not the screen around it.
import { type ComponentProps, memo, useCallback, useRef, useSyncExternalStore } from 'react';
import type { Media } from '../platform/media';
import type { DraftHandle } from '../presentation/drafts';
import { messageReady } from '../presentation/messagePictures';
import { joinDraft, splitDraft, withoutQuote } from '../presentation/quoteChips';
import { useDraft } from '../presentation/useDraft';
import type { Owned } from '../remote/client';
import type { Item } from '../remote/useAttachments';
import { useComposerMenu } from '../remote/useComposerMenu';
import { useComposerVoice } from '../remote/useComposerVoice';
import type { Picking } from '../remote/usePicking';
import { AttachmentStrip } from './AttachmentStrip';
import { Composer } from './Composer';
import { ComposerMenu, SkillChips } from './ComposerMenu';
import { ComposerNotes, hasNotes } from './ComposerNotes';
import { QuoteChips } from './QuoteChips';

/** Drawn again only when its own props or the draft change, not for each draw of the chat screen around it (see `useThreadComposer`). */
export const ChatComposer = memo(function ChatComposer({
  drafts,
  request,
  chatId,
  media,
  items,
  retry,
  remove,
  picking,
  busy,
  send,
  guard,
  ...props
}: {
  drafts: DraftHandle;
  request: Owned;
  chatId: string;
  media?: Media;
  /** The attached files: files alone are a message. */
  items: Item[];
  retry: (key: number) => void;
  remove: (key: number) => void;
  /** The camera, the photos and the files the + menu offers; null where the app has none. */
  picking: Picking | null;
  /** An action holds the screen: nothing sends now. */
  busy: boolean;
  /** Sends the draft with these skills; false when nothing went (the skills stay). */
  send: (skills: string[]) => boolean;
  /** Wraps the send, for what has to be answered first (a plan card's refusal). */
  guard: (send: () => void) => () => void;
} & Omit<
  ComponentProps<typeof Composer>,
  'draft' | 'setDraft' | 'disabled' | 'send' | 'tray' | 'carries' | 'suggest' | 'fieldProps' | 'voice'
>) {
  const [full, setFull, typeFull] = useDraft(drafts);
  // the quotes an Ask put at the head of the draft are chips; the field holds the words typed under them
  const { quotes, typed: draft } = splitDraft(full);
  const setDraft = useCallback(
    (value: string | ((old: string) => string)) =>
      setFull((old) => {
        const now = splitDraft(old);
        return joinDraft(now.quotes, typeof value === 'function' ? value(now.typed) : value);
      }),
    [setFull],
  );
  // what the field reports: as setDraft, but the keyboard's late report of the words just sent is not typing
  const typeDraft = useCallback(
    (value: string) =>
      typeFull((old) => {
        const now = splitDraft(old);
        return joinDraft(now.quotes, value);
      }),
    [typeFull],
  );
  const removeQuote = useCallback((index: number) => setFull((old) => withoutQuote(old, index)), [setFull]);
  // an Ask takes the keyboard: the field is drawn again, which focuses it
  const asked = useSyncExternalStore(drafts.subscribe, drafts.focusTick ?? (() => 0));
  // asks from before this screen opened are not this screen's: only a later one takes the keyboard
  const askedAtOpen = useRef(asked).current;
  const menu = useComposerMenu(request, chatId, draft, setDraft, typeDraft);
  const voice = useComposerVoice({ media, request, draft, setDraft });
  const carries = quotes.length > 0 || items.length > 0 || menu.skills.length > 0;
  return (
    <Composer
      {...props}
      draft={draft}
      setDraft={setDraft}
      focusKey={`${props.focusKey}:${asked}`}
      autoFocus={props.autoFocus || asked !== askedAtOpen}
      voice={voice}
      carries={carries}
      tray={
        carries || hasNotes(voice, picking) ? (
          <>
            <QuoteChips quotes={quotes} remove={removeQuote} />
            <AttachmentStrip items={items} retry={retry} remove={remove} />
            <SkillChips skills={menu.skills} remove={menu.removeSkill} />
            <ComposerNotes voice={voice} picking={picking} />
          </>
        ) : null
      }
      disabled={busy || !messageReady(full, items)}
      send={guard(() => {
        if (send(menu.skills)) menu.clearSkills();
      })}
      suggest={menu.menu ? <ComposerMenu menu={menu.menu} pick={menu.pick} /> : null}
      fieldProps={{
        onChangeText: menu.onChangeText,
        selection: menu.selection,
        onSelectionChange: menu.onSelectionChange,
        onFocus: drafts.fieldSettled,
        onBlur: drafts.fieldSettled,
      }}
    />
  );
});
