// The drawer behind Chats (design-v2 6.8): MoPilot, Pinned chats, Computers with Add, More (Usage, Scheduled, Bots, MoMo) and your avatar with Settings over a fade; the page slides right with a rounded corner.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { spring } from '../motion';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';
import { useLargeText } from '../useLargeText';
import { fadeGradient } from '../ui/ds/Fade';
import { size } from '../ui/ds/tokens';
import { useScreenInsets } from './ui';
import { typo } from '../typography';

/** How much of the screen the drawer takes (measured on Claude for iOS: 75.4 %), and the corner the page gets while it is pushed aside (the sheet radius, design-v2 section 4). */
export const DRAWER_WIDTH = 0.754;
export const PAGE_CORNER = 36;
/** A row of the drawer, its side edge and the height of the fade over the bottom. */
const ROW = 44;
const EDGE = 24;
const BOTTOM_FADE = 24;
/** The fade from the drawer's end up: full where Settings stands, gone above it. */
const FOOT_FADE = 136;
/** How much the page beside the open drawer is dimmed (design-v2 6.8: 12 %): the scrim token is 40 % black, so it is drawn at this share of itself. */
export const PAGE_DIM = 0.12 / 0.4;
/** The accent dot of a chat that needs you. */
const DOT = 8;
export type DrawerChat = { id: string; title: string; waiting?: boolean };
/** A computer: its name and its state in one word ("Online", "Asleep"). */
export type DrawerComputer = { id: string; name: string; word: string; open: () => void };
/** A destination under More; `value` is its grey figure ("42%"). */
export type DrawerMore = { key: string; title: string; value?: string; onPress: () => void };

/** One row: the name (one line, cut with an ellipsis, never a letter a line) and, at the right, a grey word that is cut first; at large text the word goes under. */
function Row({
  title,
  value,
  onPress,
  dot = false,
  label,
}: {
  title: string;
  value?: string;
  onPress: () => void;
  dot?: boolean;
  label?: string;
}) {
  const theme = useTheme();
  const large = useLargeText();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, value].filter(Boolean).join(', ')}
      onPress={onPress}
      feel="row"
      rowColor={theme.fill}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: ROW }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={large ? 3 : 1} style={{ ...typo.body, color: theme.ink }}>
          {title}
        </Text>
        {large && !!value && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{value}</Text>}
      </View>
      {dot && (
        <View accessibilityElementsHidden style={{ width: DOT, aspectRatio: 1, borderRadius: DOT / 2, backgroundColor: theme.accent }} />
      )}
      {!large && !!value && (
        <Text numberOfLines={1} style={{ ...typo.footnote, color: theme.ink2, flexShrink: 1, maxWidth: '45%' }}>
          {value}
        </Text>
      )}
    </Tap>
  );
}

/** The drawer's own column, without the page. */
export function DrawerPanel({
  pinned,
  computers,
  more,
  openChat,
  addComputer,
  initials,
  settings,
}: {
  pinned: DrawerChat[];
  computers: DrawerComputer[];
  more: DrawerMore[];
  openChat: (id: string) => void;
  /** Absent while there is no way to pair. */
  addComputer?: () => void;
  initials: string;
  settings: () => void;
}) {
  const theme = useTheme();
  const label = (text: string) => (
    <Text accessibilityRole="header" style={{ ...typo.footnoteSemibold, color: theme.ink2, paddingTop: 20, paddingBottom: 6 }}>
      {text}
    </Text>
  );
  const bottom = size.disc + BOTTOM_FADE + 16;
  return (
    <View style={{ flex: 1, backgroundColor: theme.sheet }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: EDGE, paddingBottom: bottom }}>
        <Text accessibilityRole="header" style={{ ...typo.calloutSemibold, color: theme.ink, paddingTop: 12, paddingBottom: 4 }}>
          MoPilot
        </Text>
        {pinned.length > 0 && label('Pinned')}
        {pinned.map((chat) => (
          <Row
            key={chat.id}
            title={chat.title}
            dot={chat.waiting}
            label={chat.waiting ? `${chat.title}, needs you` : chat.title}
            onPress={() => openChat(chat.id)}
          />
        ))}
        {(computers.length > 0 || addComputer) && label('Computers')}
        {computers.map((item) => (
          <Row key={item.id} title={item.name} value={item.word} onPress={item.open} />
        ))}
        {addComputer && <Row title="Add a computer" onPress={addComputer} />}
        {more.length > 0 && label('More')}
        {more.map((item) => (
          <Row key={item.key} title={item.title} value={item.value} onPress={item.onPress} />
        ))}
      </ScrollView>
      {/* no opaque patch: the list fades out under the avatar */}
      <View
        pointerEvents="none"
        style={
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            // nothing is left of the list where Settings stands
            height: FOOT_FADE,
            backgroundImage: fadeGradient(theme.sheet, 'bottom', 1),
          } as object
        }
      />
      <Tap
        accessibilityRole="button"
        accessibilityLabel="Settings"
        onPress={settings}
        feel="none"
        style={{ position: 'absolute', left: 16, bottom: 16, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: size.disc }}
      >
        <View
          accessibilityElementsHidden
          style={{
            width: size.disc,
            height: size.disc,
            borderRadius: size.disc / 2,
            backgroundColor: theme.fill,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text allowFontScaling={false} style={{ ...typo.calloutSemibold, color: theme.ink }}>
            {initials}
          </Text>
        </View>
        <Text style={{ ...typo.body, color: theme.ink }}>Settings</Text>
      </Tap>
    </View>
  );
}

/** How far (fraction of the drawer's width) or how fast (points/ms) a release must go to settle on the side it was dragged toward. */
export const SETTLE_AT = 0.5;
export const SETTLE_VELOCITY = 0.3;
/** The strip at the screen's left edge that a drag opens the drawer from. */
export const EDGE_WIDTH = 24;

/** Where a drag that began at `from` (0 closed, 1 open) is after moving `dx` points on a drawer `span` points wide. */
export const dragTo = (from: number, dx: number, span: number) => {
  'worklet';
  return Math.min(1, Math.max(0, from + dx / span));
};

/** Whether a drag released at `progress` with horizontal speed `vx` (points/ms, right positive) settles open. */
export const settlesOpen = (progress: number, vx: number) => {
  'worklet';
  return Math.abs(vx) > SETTLE_VELOCITY ? vx > 0 : progress > SETTLE_AT;
};

/** A drag of the page runs on the UI thread; these keep it from starting a drag it should not (a vertical scroll, a drag in the middle of a closed page). */
export const OFFSET = 10;
const FAR = 1e6;
/** The drawer's own layer starts under the scrim and clears as the page moves away. */

/** Sends the shared value to an end on the drawer's spring, with the finger's velocity (fractions of the drawer per second); closed ends tell the owner the drawer's content can go. Runs on either thread. */
const settleTo = (progress: SharedValue<number>, to: 0 | 1, velocity: number, reduce: boolean, hide: () => void) => {
  'worklet';
  if (reduce) {
    progress.value = to;
    if (to === 0) runOnJS(hide)();
    return;
  }
  progress.value = withSpring(to, { ...spring.drawer, velocity }, (finished) => {
    'worklet';
    // a move cut short by another one does not decide whether the content stays
    if (finished && to === 0) runOnJS(hide)();
  });
};

/**
 * The drawer behind and the page in front. One shared value (0 closed, 1 open) moves the page, its corner and the drawer's
 * visibility; `open` sends it to either end on `spring.drawer` (Claude's measured sidebar), and a pan (recognised and run on the UI thread, from the left
 * edge when closed or anywhere on the open page) writes it directly and settles on the same spring by position or speed, carrying the finger's velocity. A tap on the page's
 * visible strip closes the drawer.
 */
export function DrawerFrame({
  open,
  close,
  show,
  drawer,
  children,
}: {
  open: boolean;
  close: () => void;
  /** Opens the drawer when a drag from the edge settles open; without it the drawer opens only from its button. */
  show?: () => void;
  drawer: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  // the drawer and the pushed page run under the status bar and the home indicator as Claude's do, their content clear of both
  const inset = useScreenInsets();
  const reduce = useReducedMotion();
  // Android's back closes an open drawer rather than the app
  useHardwareBack(close, open);
  const span = width * DRAWER_WIDTH;
  const progress = useSharedValue(open ? 1 : 0);
  // what the pan reads on the UI thread
  const from = useSharedValue(0);
  const spanNow = useSharedValue(span);
  const openNow = useSharedValue(open);
  const reduceNow = useSharedValue(reduce);
  // the drawer's content is there while it is open, being dragged, and while the page slides back over it, and not otherwise
  const [shown, setShown] = useState(open);
  const dragging = useRef(false);
  useEffect(() => {
    spanNow.value = span;
    openNow.value = open;
    reduceNow.value = reduce;
  }, [span, open, reduce, spanNow, openNow, reduceNow]);
  // where the shared value is headed, so a prop that follows a settled drag does not restart the spring and lose the finger's velocity
  const target = useSharedValue(open ? 1 : 0);
  const hide = useCallback(() => setShown(false), []);
  useEffect(() => {
    if (dragging.current) return;
    const to = open ? 1 : 0;
    if (open) setShown(true);
    if (target.value === to) return;
    target.value = to;
    settleTo(progress, to, 0, reduce, hide);
  }, [open, reduce, progress, target, hide]);
  // the JS side of a drag: the content is mounted while it moves, and once it settles the owner learns where it landed
  const latest = useRef({ open, close, show });
  latest.current = { open, close, show };
  const begin = () => {
    dragging.current = true;
    setShown(true);
  };
  const land = (to: number) => {
    dragging.current = false;
    const now = latest.current;
    // a drag recognised while closed needs `show` (the pan is only enabled then), so it is there when one settles open
    if (to === 1 && !now.open) (now.show as () => void)();
    if (to === 0 && now.open) now.close();
  };
  const pan = usePanGesture({
    // closed: a drag right from the left edge; open: a drag left anywhere. A vertical drag is left to the list.
    enabled: open || !!show,
    hitSlop: open ? undefined : { left: 0, width: EDGE_WIDTH },
    activeOffsetX: open ? [-OFFSET, FAR] : [-FAR, OFFSET],
    failOffsetX: open ? [-FAR, OFFSET] : [-OFFSET, FAR],
    failOffsetY: [-OFFSET, OFFSET],
    onActivate: () => {
      'worklet';
      from.value = progress.value;
      runOnJS(begin)();
    },
    onUpdate: (e) => {
      'worklet';
      progress.value = dragTo(from.value, e.translationX, spanNow.value);
    },
    onDeactivate: (e) => {
      'worklet';
      const to = e.canceled ? (openNow.value ? 1 : 0) : settlesOpen(progress.value, e.velocityX / 1000) ? 1 : 0;
      target.value = to;
      settleTo(progress, to, e.velocityX / spanNow.value, reduceNow.value, hide);
      runOnJS(land)(to);
    },
  });
  const dim = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  const pageDim = useAnimatedStyle(() => ({ opacity: progress.value * PAGE_DIM }));
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * span }],
    borderRadius: progress.value * PAGE_CORNER,
  }));
  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1, backgroundColor: theme.drawer }}>
        <View
          style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: span, ...inset }}
          // behind the page the drawer is not read; open, the page is not
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        >
          {shown && drawer}
          {/* the drawer's own layer starts dim and clears as the page moves away */}
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: theme.scrim }, dim]}
          />
        </View>
        <Animated.View
          style={[
            {
              flex: 1,
              backgroundColor: theme.bg,
              overflow: 'hidden',
            },
            slide,
          ]}
          accessibilityElementsHidden={open}
          importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
        >
          {/* set back in on a view of its own: the page's floating footer is placed from this view's edges, not the slide's */}
          <View style={{ flex: 1, ...inset }}>{children}</View>
          {/* the dim sits over the page itself, inside its rounded corner */}
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: theme.scrim }, pageDim]}
          />
        </Animated.View>
        {open && (
          // the visible strip of the page closes the drawer, as a tap on Claude's does
          <Tap
            feel="none"
            accessibilityRole="button"
            accessibilityLabel="Close menu"
            onPress={close}
            style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: width * (1 - DRAWER_WIDTH) }}
          />
        )}
      </View>
    </GestureDetector>
  );
}
