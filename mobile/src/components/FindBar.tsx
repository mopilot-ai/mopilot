// Find in a chat: "[ term ] 2/7 ^ v x" under the header. It searches the rows the phone holds and loads earlier messages on request, newest match first; the term and the matches are never written anywhere.
import { type ComponentRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type ScrollView, Text, TextInput, View } from 'react-native';
import { type Found, findMatches, matchIndex } from '../presentation/findMatches';
import type { KeyedRow } from '../presentation/toolRuns';
import type { Thread } from '../presentation/thread';
import type { ChatFind } from '../remote/useChatFind';
import { useTheme } from '../theme';
import { typo, typoWeight } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { Icon, IconButton } from './Icon';
import { FIND_LEAD } from './recycledJump';

/** Pages of earlier messages one request reads before it stops and can be asked again. */
export const HUNT_PAGES = 10;

type Earlier = {
  more: boolean | null;
  omitted: boolean;
  busy: boolean;
  error: string | null;
  load: (thread: Thread) => unknown;
};
type At = { key: string; ordinal: number };
/** A search through earlier messages: the oldest match it started from (null: there was none), and the pages asked for. */
type Hunt = { from: At | null; pages: number };

export function FindBar({
  find,
  rows,
  thread,
  earlier,
  canPageBack,
  reveal,
  scroller,
  jumpTo,
  dropJump,
}: {
  find: ChatFind;
  /** every row the phone holds for this chat, oldest first */
  rows: readonly KeyedRow[];
  thread: Thread | null;
  earlier: Earlier;
  /** the chat has a row to read earlier messages from */
  canPageBack: boolean;
  /** mounts the row, when the transcript's window starts after it */
  reveal: (key: string) => void;
  scroller: { current: ComponentRef<typeof ScrollView> | null };
  /** A recycled list goes to the row by its index (the row is not mounted to be measured); true when it will, and it alone then moves the view. */
  jumpTo?: (key: string) => boolean;
  /** The recycled list's jump is not wanted any more: there is no match, or the bar is gone. */
  dropJump?: () => void;
}) {
  const theme = useTheme();
  const [term, setTerm] = useState('');
  const [at, setAt] = useState<At | null>(null);
  const [hunt, setHunt] = useState<Hunt | null>(null);
  const matches = useMemo(() => findMatches(rows, term), [rows, term]);
  const index = matchIndex(matches, at);
  const current: Found | undefined = matches[index];
  const older = canPageBack && !!thread && earlier.more !== false;
  const wanted = useRef(false);
  const move = useRef(0);
  const drop = useRef(dropJump);
  drop.current = dropJump;
  useLayoutEffect(
    () => () => {
      move.current++;
      drop.current?.();
    },
    [],
  );

  function go(match: Found | undefined) {
    move.current++;
    wanted.current = !!match;
    setAt(match ? { key: match.key, ordinal: match.ordinal } : null);
    find.setRow(match?.key ?? null);
    if (!match) return dropJump?.();
    if (jumpTo?.(match.key)) wanted.current = false;
    else reveal(match.key);
  }
  // the marker is in the list once the commit that moved it is done
  useEffect(() => {
    const marker = find.marker.current;
    if (!wanted.current || !marker) return;
    wanted.current = false;
    const list = scroller.current;
    if (!list) return;
    const inner = (list as { getInnerViewRef?: () => unknown }).getInnerViewRef?.() ?? null;
    const intent = move.current;
    marker.measureLayout(
      inner as never,
      (_x: number, y: number) => {
        if (move.current === intent && scroller.current === list && find.marker.current === marker)
          list.scrollTo({ y: Math.max(0, y - FIND_LEAD), animated: true });
      },
      () => {
        /* the row is not laid out: the next step asks again */
      },
    );
  });

  function search(text: string) {
    setTerm(text);
    setHunt(null);
    go(findMatches(rows, text).at(-1));
  }
  function lookEarlier() {
    if (!older || hunt || !term.trim()) return;
    move.current++;
    wanted.current = false;
    const first = matches[0];
    setHunt({ from: first ? { key: first.key, ordinal: first.ordinal } : null, pages: 1 });
    void earlier.load(thread as Thread);
  }
  // one page at a time until a match older than the ones known turns up, the chat starts, a page fails or the limit is reached
  useEffect(() => {
    if (!hunt) return;
    const gained = hunt.from ? matchIndex(matches, hunt.from) : matches.length;
    if (gained > 0) {
      setHunt(null);
      go(matches[gained - 1]);
    } else if (!earlier.busy) {
      if (earlier.error || !older || hunt.pages >= HUNT_PAGES) return setHunt(null);
      setHunt({ ...hunt, pages: hunt.pages + 1 });
      void earlier.load(thread as Thread);
    }
  });
  const previous = () => {
    if (index > 0) go(matches[index - 1]);
    else if (older) lookEarlier();
    else go(matches.at(-1));
  };
  const next = () => matches.length && go(matches[(index + 1) % matches.length]);
  const close = () => {
    move.current++;
    wanted.current = false;
    setHunt(null);
    find.close();
  };

  const quiet = { ...typo.footnote, color: theme.ink2 };
  const status = hunt
    ? 'Searching earlier messages…'
    : !term.trim()
      ? ''
      : (earlier.error ??
        (older
          ? ''
          : earlier.omitted
            ? 'Some earlier messages are only on your computer.'
            : matches.length
              ? ''
              : 'No matches in this chat.'));
  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 4, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        <TextInput
          autoFocus
          value={term}
          onChangeText={search}
          onSubmitEditing={previous}
          submitBehavior="submit"
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Find in chat"
          placeholderTextColor={theme.ink3}
          accessibilityLabel="Find in chat"
          style={{
            flex: 1,
            minHeight: 40,
            borderRadius: 20,
            paddingHorizontal: 14,
            ...typo.body,
            color: theme.ink,
            backgroundColor: theme.surface,
          }}
        />
        <Text accessibilityLiveRegion="polite" style={{ ...quiet, minWidth: 44, textAlign: 'center' }}>
          {term.trim() ? `${index + 1}/${matches.length}` : ''}
        </Text>
        <IconButton label="Previous match" onPress={previous}>
          <Icon name="chevron.up" glyph="⌃" size={16} color={matches.length || older ? theme.ink : theme.ink3} />
        </IconButton>
        <IconButton label="Next match" onPress={next}>
          <Icon name="chevron.down" glyph="⌄" size={16} color={matches.length ? theme.ink : theme.ink3} />
        </IconButton>
        <IconButton label="Close find" onPress={close}>
          <Icon name="xmark" glyph="✕" size={14} />
        </IconButton>
      </View>
      {!!current && (
        <Text numberOfLines={2} style={{ ...quiet, paddingHorizontal: 14 }}>
          {current.before}
          <Text style={{ color: theme.ink, fontWeight: typoWeight.semibold }}>{current.found}</Text>
          {current.after}
        </Text>
      )}
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={{ ...quiet, paddingHorizontal: 14 }}>
          {status}
        </Text>
      )}
      {!!term.trim() && (older || !!hunt) && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={hunt ? 'Stop searching' : 'Search earlier messages'}
          onPress={hunt ? () => setHunt(null) : lookEarlier}
          hitSlop={8}
          style={{ minHeight: 32, justifyContent: 'center', paddingHorizontal: 14 }}
        >
          <Text style={{ ...typo.footnote, color: theme.accent }}>{hunt ? 'Stop' : 'Search earlier messages'}</Text>
        </Tap>
      )}
    </View>
  );
}
