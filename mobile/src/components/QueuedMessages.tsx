// A chat's messages the computer has not accepted yet, as your own bubbles with one quiet line under each: what it waits for, or why it did not go, and what can be done about it (edited in place until it goes, sent again, cancelled).
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { parseUserText } from '../../../shared/userText.mjs';
import { ChatMark } from '../chat/ChatSurface';
import { pinnedField } from '../chat/useFieldInSight';
import type { MobileRuntime } from '../contracts';
import { useMacLink } from '../macLink';
import { FILES_LOST, isUnconfirmed, type QueuedSend } from '../outbox';
import { reworded, wordsIn } from '../presentation/reworded';
import { useSentReport } from '../remote/sentPlace';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { useTranslation } from '../ui/i18n';
import { authoredCardOf, authoredTitle } from './AuthoredCard';
import { Icon } from './Icon';
import { MessageImages } from './MessageImages';
import { RiseIn } from './RiseIn';
import { Field } from './ui';
import { BUBBLE_WIDTH, YourBubble, YOURS_ABOVE } from './YourBubble';

/** The calls the list makes, from the runtime. */
export const queueCalls = (runtime: MobileRuntime) => ({
  cancel: (id: string) => runtime.cancelSend(id),
  hold: (id: string, on: boolean) => runtime.holdSend(id, on),
  retry: (id: string) => runtime.retrySend(id),
  edit: (id: string, text: string) => runtime.editSend(id, text),
});

/** How long a message on its way says nothing but its own words: most are taken sooner, and a line that comes and goes makes the bubble jump. */
export const SENDING_QUIET_MS = 1500;
/** How long it says "Sending" before it says what it waits for: a connection that comes back within this is not worth telling. */
export const SENDING_MS = 60_000;

/** Whether a message before this one in the same chat needs the person (`inHand`: its words are being changed): it holds back the ones after it, so none overtakes it. */
const isBehind = (items: QueuedSend[], index: number, inHand?: string) => {
  const { pairId, chatId } = items[index];
  return items
    .slice(0, index)
    .some((item) => (item.status === 'failed' || item.id === inHand) && item.chatId === chatId && item.pairId === pairId);
};

/** How long ago the message was sent, drawn again only when what is said of it changes. */
function useAge(at: number): number {
  const [now, setNow] = useState(() => Date.now());
  const age = now - at;
  const next = [SENDING_QUIET_MS, SENDING_MS].find((mark) => age < mark);
  useEffect(() => {
    if (next === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, at + next - Date.now()));
    return () => clearTimeout(timer);
  }, [at, next]);
  return age;
}

type Say = { text: string; bad?: true; waits?: true };

/** What is said of a message that has not gone out; null while there is nothing to say yet. `line`: what it waits for, where that is known. */
function useWords(item: QueuedSend, line: string | undefined): Say | null {
  const { t } = useTranslation();
  const mac = useMacLink();
  const age = useAge(item.at);
  if (item.status === 'failed') {
    if (item.error === FILES_LOST) return { text: t('transcript.filesGone'), bad: true };
    if (isUnconfirmed(item)) return { text: item.final ? t('transcript.checkChat') : t('transcript.notConfirmed'), bad: true };
    return { text: t('transcript.notSent', { why: item.error }), bad: true };
  }
  if (line !== undefined) return { text: line, waits: true };
  // a list of every computer's messages (Settings) holds some for one that is not connected now
  const others = mac.pairId !== null && mac.pairId !== item.pairId;
  if (others || mac.away !== null || (!mac.online && age >= SENDING_MS)) return { text: t('transcript.sendsLater'), waits: true };
  return age < SENDING_QUIET_MS ? null : { text: t('transcript.sending') };
}

type Act = { title: string; label: string; press: () => void; disabled?: boolean };

/** How far above and below its word an action still takes a tap. */
const REACH = 13;
/** How far the rows above may push the message being changed before the page brings it back: less than the native list's own limit (ChatScroll.swift, `pinLoss`). */
const PUSHED = 120;

/**
 * The line under a message: its words and what can be done, one after another, wrapped like text when they need two lines. The actions go
 * to the next line together: alone there, Cancel stood right under Edit, took the taps meant for it and threw the message away.
 */
function Caption({ say, acts }: { say: Say | null; acts: Act[] }) {
  const theme = useTheme();
  // whether the actions stand beside the words; the dot between the two keeps its room under them, so showing it never moves a line
  const [beside, setBeside] = useState(false);
  const dot = (seen: boolean) => (
    <Text accessible={false} style={{ ...typo.footnote, color: theme.ink2, opacity: seen ? 1 : 0 }}>
      {' · '}
    </Text>
  );
  return (
    <View
      style={{
        alignSelf: 'flex-end',
        maxWidth: BUBBLE_WIDTH,
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingHorizontal: 4,
      }}
    >
      {say?.waits && (
        <View style={{ marginRight: 4 }}>
          <Icon name="clock" glyph="◷" size={12} color={theme.ink2} />
        </View>
      )}
      {say && (
        <Text style={{ ...typo.footnote, color: say.bad ? theme.bad : theme.ink2, flexShrink: 1, textAlign: 'right' }}>{say.text}</Text>
      )}
      {acts.length > 0 && (
        // at the largest text sizes two actions may still need two lines: those stand as far apart as both reach
        <View
          onLayout={(event) => setBeside(event.nativeEvent.layout.y < REACH)}
          style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', rowGap: 2 * REACH }}
        >
          {say && dot(beside)}
          {acts.map((act, i) => (
            <Fragment key={act.title}>
              <Tap
                accessibilityRole="button"
                accessibilityLabel={act.label}
                accessibilityState={{ disabled: act.disabled }}
                disabled={act.disabled}
                onPress={act.press}
                hitSlop={{ top: REACH, bottom: REACH, left: 6, right: 6 }}
                style={{ opacity: act.disabled ? 0.4 : 1 }}
              >
                <Text style={{ ...typo.footnoteSemibold, color: theme.accent }}>{act.title}</Text>
              </Tap>
              {i < acts.length - 1 && dot(true)}
            </Fragment>
          ))}
        </View>
      )}
    </View>
  );
}

/** The line of one message; nothing is offered for one that is just going out. */
function Foot({ item, line, acts, editing }: { item: QueuedSend; line?: string; acts: Act[]; editing: boolean }) {
  const say = useWords(item, line);
  if (editing) return <Caption say={null} acts={acts} />;
  return say && <Caption say={say} acts={item.status === 'sending' ? [] : acts} />;
}

export type QueuedMessagesProps = {
  items: QueuedSend[];
  picturesFor?: (id: string) => string[] | undefined;
  cancel: (id: string) => void;
  retry: (id: string) => void;
  /** A harness move is not confirmed, so a retry must not go to the previous agent. */
  retryBlocked?: boolean;
  /** Keeps a message from going out while its words are being changed here, and lets it go. */
  hold?: (id: string, on: boolean) => unknown;
  /** A message is opened to be changed: the page brings it into view, above the keyboard. `again`: what joined above it has pushed it down since. */
  onEdit?: (item: QueuedSend, again: boolean) => void;
  /** Another page stands over the one this list is on: what was being changed here is given up, as on a page that is closed, or the message would wait for good. */
  covered?: boolean;
  /** Rewrites a waiting message; absent where editing is not offered. */
  edit?: (id: string, text: string) => boolean;
  /** What a waiting message says it waits for (the Mac's queue says "after this reply", not "reconnects"). */
  queuedLine?: string;
  /** Edit as the Mac's queue has it: the message leaves the queue and its words go back to the composer. */
  takeBack?: (id: string) => void;
  /** Whether that one message can come back (not one with files, which the composer cannot take back). */
  canTakeBack?: (id: string) => boolean;
  /** What one waiting message says it waits for, where it differs from the rest (the machine is away, a sign-in). */
  lineOf?: (id: string) => string | undefined;
  /** Shown only: the messages cannot be changed from here (MoMo's queue has no phone call to take one back). */
  readOnly?: boolean;
  /** False for a copy of the outbox drawn on another page, which has no ghost over it. */
  rises?: boolean;
  /** The newest message tells the chat's pin where it sits (not where the chat knows its own baseline, as MoMo's). */
  pins?: boolean;
  /** The native surface's mark id of a waiting message (the same id its pending copy and the computer's record carry). */
  markOf?: (item: QueuedSend) => string;
};

export function QueuedMessages({
  items,
  cancel,
  retry,
  hold,
  onEdit,
  covered = false,
  edit,
  queuedLine,
  takeBack,
  canTakeBack,
  lineOf,
  picturesFor,
  readOnly = false,
  retryBlocked = false,
  rises = true,
  pins = true,
  markOf,
}: QueuedMessagesProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  // a held message MoPilot wrote (a routine's report) reads as its one-line title, never the model's instruction; one sent again with what it quoted reads as its words
  const shown = (text: string) => {
    const card = authoredCardOf(text);
    return card ? authoredTitle(card, t) : parseUserText(text).text;
  };
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  if (covered && editing) setEditing(null);
  // one that went out (or was refused) all the same cannot be changed: the edit has nowhere to land
  const canEdit = (item: QueuedSend) => item.status === 'queued' && !item.attempted && !!edit && reworded(item.text, '') !== null;
  const opened = items.find((item) => item.id === editing?.id && canEdit(item));
  const inHand = opened?.id;
  const toTop = useRef<(() => void) | undefined>(undefined);
  toTop.current = opened && (() => onEdit?.(opened, true));
  const changed = useCallback((field: object | null) => pinnedField(field, () => toTop.current?.()), []);
  // where the list stood when that message was last brought into view
  const broughtAt = useRef(0);
  const holder = useRef(hold);
  holder.current = hold;
  useEffect(() => {
    if (inHand === undefined) return;
    holder.current?.(inHand, true);
    return () => void holder.current?.(inHand, false);
  }, [inHand]);
  // where the newest message sits in the list's content (this list's own place plus its place in the list), for the pin
  const sent = useSentReport();
  // no bubble left: what it said is not to be told again
  useLayoutEffect(() => {
    if (!items.length) sent.drop();
  });
  const place = useRef<{ root: number | null; item: number | null }>({ root: null, item: null });
  const report = () => {
    const { root, item } = place.current;
    if (pins && root !== null && item !== null) sent.say(root + item);
  };
  if (!items.length) {
    // not drawn: where it was is no longer where the next message will be
    place.current = { root: null, item: null };
    return null;
  }
  const actsOf = (item: QueuedSend, editable: boolean): Act[] => {
    if (readOnly) return [];
    const act = (title: string, press: () => void, disabled = false): Act => ({
      title: t(`transcript.${title}`),
      label: t(`transcript.${title}Said`),
      press,
      disabled,
    });
    if (item.status === 'failed') {
      const again = item.error === FILES_LOST ? 'sendWithout' : 'sendAgain';
      return [...(item.final ? [] : [act(again, () => retry(item.id), retryBlocked)]), act('delete', () => cancel(item.id))];
    }
    const back = takeBack && (canTakeBack?.(item.id) ?? true) ? () => takeBack(item.id) : null;
    const open = () => {
      // its own words: what it quotes goes out with it, whatever they become
      setEditing({ id: item.id, text: wordsIn(item.text) });
      broughtAt.current = place.current.root ?? 0;
      onEdit?.(item, false);
    };
    const change = editable ? open : back;
    return [...(change ? [act('edit', change)] : []), act('cancel', () => cancel(item.id))];
  };
  return (
    <View
      style={{ gap: 8 }}
      onLayout={(event) => {
        const top = event.nativeEvent.layout.y;
        place.current.root = top;
        report();
        // a computer that is back brings its rows all at once
        if (!opened || top - broughtAt.current <= PUSHED) return;
        broughtAt.current = top;
        toTop.current?.();
      }}
    >
      {items.map((item, index) => {
        const editable = canEdit(item);
        const pictures = picturesFor?.(item.id) ?? item.pictures;
        const mine = item.id === inHand ? editing : null;
        const wordless = !item.text.trim();
        // what goes with the message and has no tile here
        const others = item.attachments.length - (pictures?.length ?? 0);
        return (
          <RiseIn
            rises={rises}
            key={item.id}
            onLayout={
              index === items.length - 1
                ? (event) => {
                    place.current.item = event.nativeEvent.layout.y;
                    report();
                  }
                : undefined
            }
            style={{ marginTop: YOURS_ABOVE }}
          >
            {markOf && <ChatMark id={markOf(item)} />}
            {!!pictures?.length && <MessageImages local={pictures} count={pictures.length} />}
            {(mine || !wordless || !pictures?.length || others > 0) && (
              <YourBubble wide={!!mine}>
                {mine ? (
                  <Field
                    ref={changed}
                    multiline
                    autoFocus
                    accessibilityLabel={t('transcript.editSaid')}
                    value={mine.text}
                    onChangeText={(text) => setEditing({ id: item.id, text })}
                    style={{ borderWidth: 0, backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: 0, ...typo.body }}
                  />
                ) : (
                  <Text selectable style={{ ...typo.body, color: theme.ink }}>
                    {!wordless
                      ? shown(item.text)
                      : item.images && !pictures?.length
                        ? t('transcript.pictures', { count: item.images })
                        : t('transcript.files', { count: others })}
                  </Text>
                )}
              </YourBubble>
            )}
            <Foot
              item={item}
              line={lineOf?.(item.id) ?? queuedLine ?? (isBehind(items, index, inHand) ? t('transcript.waitsAbove') : undefined)}
              editing={!!mine}
              acts={
                mine
                  ? [
                      { title: t('transcript.discard'), label: t('transcript.discardSaid'), press: () => setEditing(null) },
                      {
                        title: t('transcript.save'),
                        label: t('transcript.saveSaid'),
                        disabled: !mine.text.trim() && !item.attachments.length,
                        press: () => {
                          if (edit?.(item.id, reworded(item.text, mine.text)!)) setEditing(null);
                        },
                      },
                    ]
                  : actsOf(item, editable)
              }
            />
          </RiseIn>
        );
      })}
    </View>
  );
}
