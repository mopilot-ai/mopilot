// One chat in the Chats home (design-v2 6.1): its title and time with one mark column at the line's end, and one grey fact under it; flat, no glyph, no border.
import { memo } from 'react';
import { Text, View } from 'react-native';
import { usePerfRender } from '../perfLog';
import { Tap } from '../ui/ds/Tap';
import { useMacLink } from '../macLink';
import { useLargeText } from '../useLargeText';
import { accountChip, chatChips, type ChatStateChip } from '../presentation/chatChips';
import { hostCardLine, hostOfflineLine, type Machine } from '../remote/machines';
import { rowFact, rowMark, rowTitle } from '../presentation/homeRows';
import { ageLabel, changesOf, type Changes } from '../presentation/chatRowParts';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';

/** The mark column at a title line's end: one width for the accent dot and the small ink dot, so marks stand in one column. */
export const MARK_COLUMN = 10;
/** The room a parent's fold ("3" and its chevron) takes at the end of the second line. */
const FOLD_ROOM = 52;
const DOT_ASK = 10;
const DOT_UNREAD = 6;
/** The page edge a row keeps, and how far a sub-chat is indented under its parent. */
const EDGE = 16;
const NESTED_INDENT = 36;

export type ChatListItem = {
  id: string;
  title?: string;
  state?: string;
  unread?: boolean;
  harness?: string;
  /** When the computer last heard from the chat (epoch ms). */
  at?: number;
  /** When its running turn began (epoch ms); an older computer sends none. */
  since?: number;
  pinned?: boolean;
  project?: string | null;
  projectId?: string | null;
  /** What tells this chat's project from another of its name (sent by the Mac for a shared name only). */
  projectHint?: string;
  /** The login the chat runs on, where the Mac has several to tell apart. */
  account?: string;
  /** The login is the computer's default one: the row does not say it (the Mac flags it; an older Mac sends none and the row says it as before). */
  accountDefault?: boolean;
  /** The lines the chat's folder changed since its last commit; an older computer sends none. */
  changes?: Changes;
  /** The chat that started this one (a linked session), which the list nests it under; an older computer sends none. */
  parentId?: string;
  /** How a linked session's last turn ended: finished, failed, stopped or lost. */
  ended?: string;
  /** The host machine the chat runs on, when it is not the Mac (Remote Run); an older computer sends none. */
  hostId?: string;
  /** A card the machine's Host waits on is why this chat waits (the phone's own path knows it, the Mac does not). */
  hostCard?: boolean;
  /** What the chat asks, the last agent line, a start waiting for its computer, a spent plan: sent by newer computers, absent from older ones. */
  ask?: string;
  last?: string;
  queued?: boolean;
  limit?: string;
};

/** The clock moved on, but not past anything this row says: its age label and its chips (state, "No recent update") read the same at both times, so the once-a-minute tick draws only the rows whose words changed. */
function sameMinute(
  a: { chat: ChatListItem; now?: number; offline?: boolean },
  b: { chat: ChatListItem; now?: number; offline?: boolean },
) {
  if (a.now === b.now) return true;
  const x = a.now ?? Date.now();
  const y = b.now ?? Date.now();
  const facts = (o: typeof b, at: number) =>
    JSON.stringify([rowFact(o.chat, { now: at, offline: !!o.offline }), chatChips(o.chat, at, !!o.offline)]);
  return ageLabel(b.chat.at, x) === ageLabel(b.chat.at, y) && facts(b, x) === facts(b, y);
}

/** `open` is rebuilt on every render of the list and only ever opens this chat, so a row redraws when what it shows changes: a list of hundreds stays cheap while the screen updates. */
export const ChatRow = memo(
  ChatRowView,
  (a, b) =>
    a.chat === b.chat &&
    a.subtitle === b.subtitle &&
    sameMinute(a, b) &&
    a.offline === b.offline &&
    a.disabled === b.disabled &&
    a.quick === b.quick &&
    a.nested === b.nested &&
    a.family === b.family &&
    a.machines === b.machines &&
    a.longTitle === b.longTitle &&
    a.parent === b.parent &&
    !!a.hold === !!b.hold,
);

function ChatRowView({
  chat,
  open,
  subtitle,
  now,
  offline = false,
  disabled = false,
  quick = false,
  nested = false,
  family = null,
  machines = null,
  longTitle = false,
  parent = false,
  hold,
}: {
  chat: ChatListItem;
  open: () => void;
  /** A long press, or the screen reader's "Chat actions": opens the row's menu. Absent where the chat cannot be acted on now. */
  hold?: () => void;
  /** The project, put first in the fact where the row does not stand under its project's header (presentation/homePlan.ts factProject). */
  subtitle?: string;
  /** The time the list reads the chat's age at; it moves on once a minute, so a row can turn to "No recent update" while the screen is open. */
  now?: number;
  /** The list is the last one read: no state is claimed for any chat. */
  offline?: boolean;
  /** The chat cannot be opened now (the computer is away and not being waited for). */
  disabled?: boolean;
  /** Tapping opens a quick review of what the chat asks, not the chat. */
  quick?: boolean;
  /** A sub-chat listed under the chat that started it: indented, a smaller title. */
  nested?: boolean;
  /** The most urgent state among this chat's folded sub-chats: one waiting marks the parent. */
  family?: ChatStateChip | null;
  /** The machines the Mac reports, to name a chat's Host when the Mac is away. */
  machines?: Machine[] | null;
  /** Its first words match another chat's in the section: the title takes two lines. */
  longTitle?: boolean;
  /** Its sub-chats' fold is drawn over the end of the second line (HomeSections FamilyFold), which is kept for it. */
  parent?: boolean;
}) {
  usePerfRender('ChatRow');
  // the words of the fact change with the language: the hook draws the row again then, whatever the memo says
  useTranslation();
  const theme = useTheme();
  const large = useLargeText();
  const mac = useMacLink();
  const at = now ?? Date.now();
  const chips = chatChips(chat, at, offline);
  const account = accountChip(chat.account);
  const title = rowTitle(chat);
  const changes = changesOf(chat.changes);
  const age = ageLabel(chat.at, at);
  // a parent that is not waiting itself waits for you through a sub-chat
  const childWaits = chips.state !== 'needsYou' && family === 'needsYou';
  // a chat on a Host runs on while the Mac is away: its line says where, as the Mac words it
  const host = (chat.hostCard ? hostCardLine(machines, chat.hostId) : null) ?? hostOfflineLine(machines, chat.hostId, mac.away);
  const fact = rowFact(chat, { now: at, offline, project: subtitle, childWaits, host });
  const mark = rowMark(chat, { offline, childWaits });
  // the default login is what every chat runs on: it is said where it is not
  const text = [fact?.words, chat.accountDefault ? null : account].filter(Boolean).join(' · ');
  const wide = large || longTitle;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`Open chat ${title}`}
      accessibilityHint={quick ? 'Opens a quick review of what it asks' : undefined}
      accessibilityValue={{
        text: [
          childWaits ? fact?.words : chips.stateLabel,
          chips.harness,
          account && `Account ${account}`,
          chat.pinned === true ? 'Pinned' : '',
          changes && `${changes.added} added, ${changes.removed} removed`,
          chat.hostId ? 'Runs on a host' : mac.away ? `Your computer is ${mac.away}` : '',
        ]
          .filter(Boolean)
          .join(', '),
      }}
      onPress={open}
      onLongPress={hold}
      delayLongPress={350}
      accessibilityActions={hold ? [{ name: 'chatActions', label: 'Chat actions' }] : undefined}
      onAccessibilityAction={hold ? () => hold() : undefined}
      disabled={disabled}
      accessibilityState={{ disabled }}
      feel="row"
      rowColor={theme.fill}
      style={{
        minHeight: nested ? 52 : 64,
        justifyContent: 'center',
        paddingVertical: 8,
        paddingLeft: EDGE + (nested ? NESTED_INDENT : 0),
        paddingRight: EDGE,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text
          numberOfLines={wide ? 2 : 1}
          style={{ flex: 1, ...(nested ? typo.subhead : mark === 'ask' ? typo.calloutSemibold : typo.callout), color: theme.ink }}
        >
          {title}
        </Text>
        {/* a chat that asks shows no time: the accent dot says it */}
        {mark !== 'ask' && !!age && (
          <Text style={{ ...typo.footnote, lineHeight: (nested ? typo.subhead : typo.callout).lineHeight, color: theme.ink2 }}>{age}</Text>
        )}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ width: MARK_COLUMN, height: nested ? 20 : 22, alignItems: 'center', justifyContent: 'center' }}
        >
          {mark && (
            <View
              style={{
                width: mark === 'ask' ? DOT_ASK : DOT_UNREAD,
                height: mark === 'ask' ? DOT_ASK : DOT_UNREAD,
                borderRadius: DOT_ASK / 2,
                backgroundColor: mark === 'ask' ? theme.accent : theme.ink,
              }}
            />
          )}
        </View>
      </View>
      {(!!text || parent) && (
        <Text
          numberOfLines={fact?.wrap ? 2 : 1}
          style={{
            ...(nested ? typo.footnote : typo.subhead),
            color: fact?.bad ? theme.bad : theme.ink2,
            marginRight: parent ? FOLD_ROOM : 0,
          }}
        >
          {text || ' '}
        </Text>
      )}
    </Tap>
  );
}
