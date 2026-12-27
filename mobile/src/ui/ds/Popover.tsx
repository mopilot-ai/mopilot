// The design system's popover (plus menu, header menu, view menu): glass rows that grow out of the control that opened them, over a page that is not dimmed; rows are 52 high with a 24 icon box and a value in ink2.
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { letterWidth } from '../../components/rowLayout';
import { ease, popover } from '../../motion';
import { useTheme } from '../../theme';
import { typo } from '../../typography';
import { useHardwareBack } from '../../useHardwareBack';
import { useLargeText } from '../../useLargeText';
import { useTranslation } from '../i18n';
import { Glass } from './Glass';
import { Hairline } from './Hairline';
import { placePopover, POPOVER_WIDTH, valuesBelow, type Grow, type Rect } from './popoverPlace';
import { Tap } from './Tap';
import { useReducedMotionEnabled } from './useReducedMotion';

/** The glass with an opacity of its own: the one place a fade may sit (see Glass). */
const FadingGlass = Animated.createAnimatedComponent(Glass);

/** Rows are this high; the icon sits in a 24 box at the left inset and the text starts at 64 (24 without an icon). */
export const POPOVER_ROW = 52;
const ROW_INSET = 24;
const ICON_BOX = 24;
const TEXT_AT = 64;
/** The first row is this far from the top, the last this far from the bottom. */
const PAD = 8;
/** A divider has this much air above and below, and is inset like the text. */
const DIVIDER_AIR = 6;

type Context = { close: () => void; claimFirst: (node: unknown) => void; below: boolean };
const PopoverContext = createContext<Context | null>(null);

/** The letters of every row that shows a value, its label with it. */
const valuedRows = (children: ReactNode): number[] =>
  Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const props = (child as ReactElement<{ label?: string; value?: string; children?: ReactNode }>).props;
    if (typeof props.value === 'string') return [letterWidth(`${props.label ?? ''}${props.value}`)];
    return props.children ? valuedRows(props.children) : [];
  });

/**
 * Drawn above the page where its owner mounts it (at the screen's root, like the sheet: `anchor` is in window points). It does not dim the page.
 * It grows from the control's corner (`grow`) by scale 0.9 to 1 and fade in 0.25 s, leaves in 0.15 s; Reduce Motion only fades.
 * A tap outside closes it and does nothing else, the hardware back and VoiceOver's escape close it, and VoiceOver starts on its first row.
 */
export function Popover({
  open,
  onClose,
  anchor,
  grow,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchor: Rect;
  grow: Grow;
  children: ReactNode;
}) {
  const reduce = useReducedMotionEnabled();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  useHardwareBack(onClose, open);
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(open);
  // the rows' natural height, known after the first draw (hidden); until then the popover is drawn invisible
  const [natural, setNatural] = useState<number | null>(null);
  const first = useRef<unknown>(null);
  const claimFirst = useCallback((node: unknown) => {
    first.current ??= node;
  }, []);
  // larger text widens the popover with it (to a third more, and never past the screen's edges)
  const wide = Math.min(POPOVER_WIDTH * Math.min(1.35, Math.max(1, window.fontScale)), window.width - 32);
  const below = valuesBelow(valuedRows(children), useLargeText());
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const gone = (finished?: boolean) => {
      'worklet';
      if (finished) runOnJS(setMounted)(false);
    };
    progress.value = withTiming(0, { duration: popover.outMs, easing: Easing.bezier(...ease.exit) }, gone);
  }, [open, mounted, progress]);
  useEffect(() => {
    if (!open || natural === null) return;
    progress.value = withTiming(1, { duration: popover.inMs, easing: Easing.bezier(...ease.enter) });
    // VoiceOver starts on the first row, as it does in a system menu
    if (first.current) AccessibilityInfo.sendAccessibilityEvent(first.current as never, 'focus');
  }, [open, natural, progress]);
  useEffect(() => {
    if (!mounted) {
      setNatural(null);
      first.current = null;
    }
  }, [mounted]);
  const placed = useMemo(
    () => placePopover({ anchor, grow, size: { width: wide, height: (natural ?? 0) + PAD * 2 }, window, insets }),
    [anchor, grow, wide, natural, window, insets],
  );
  const { t } = useTranslation();
  const scale = !reduce;
  // the fade is on the glass's own style and the scale on the wrapper: real glass is never installed under a parent whose opacity is below 1 when it first lays out
  const motion = useAnimatedStyle(() => ({
    transform: scale ? [{ scale: popover.from + (1 - popover.from) * progress.value }] : [],
  }));
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  const context = useMemo(() => ({ close: onClose, claimFirst, below }), [onClose, claimFirst, below]);
  if (!mounted) return null;
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      {/* the page is not dimmed; this only takes the tap that closes the popover so it reaches nothing under it */}
      <Tap
        feel="none"
        accessibilityRole="button"
        accessibilityLabel={t('momoTasks.dismiss')} // the catalog's one generic "Dismiss", shared rather than adding a key
        onPress={onClose}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <Animated.View
        accessibilityRole="menu"
        style={[
          {
            position: 'absolute',
            left: placed.left,
            top: placed.top,
            width: placed.width,
            transformOrigin: [placed.origin.x, placed.origin.y, 0],
          },
          motion,
        ]}
      >
        <FadingGlass shape="card" radius={32} text style={[{ height: natural === null ? undefined : placed.height }, fade]}>
          <ScrollView scrollEnabled={placed.scrolls} bounces={false} showsVerticalScrollIndicator={false}>
            <View onLayout={(e) => setNatural(e.nativeEvent.layout.height - PAD * 2)} style={{ paddingVertical: PAD }}>
              <PopoverContext.Provider value={context}>{children}</PopoverContext.Provider>
            </View>
          </ScrollView>
        </FadingGlass>
      </Animated.View>
    </View>
  );
}

/**
 * One row: the label (17), its value in ink2 at the right or under it (see valuesBelow), an icon in a 24 box. A tap does `onPress` and closes the popover.
 * `disabled` can be the reason ("Needs a computer"), drawn as a second line; the row is quiet and does nothing. `tone="bad"` is for what discards something.
 */
export function PopoverRow({
  label,
  value,
  icon,
  tone = 'ink',
  disabled = false,
  onPress,
}: {
  label: string;
  value?: string;
  icon?: ReactNode;
  tone?: 'ink' | 'bad';
  /** true, or the reason the row cannot be used now */
  disabled?: boolean | string;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const context = useContext(PopoverContext);
  const node = useRef<ComponentRef<typeof Tap>>(null);
  useEffect(() => context?.claimFirst(node.current), [context]);
  const off = !!disabled;
  const ink = off ? theme.ink2 : tone === 'bad' ? theme.bad : theme.ink;
  const reason = typeof disabled === 'string' ? disabled : undefined;
  const under = reason ?? (context?.below ? value : undefined);
  const beside = under ? undefined : value;
  return (
    <Tap
      ref={node}
      accessibilityRole="menuitem"
      accessibilityLabel={[label, value, reason].filter(Boolean).join(', ')}
      accessibilityState={{ disabled: off }}
      disabled={off}
      feel="row"
      rowColor={theme.fill}
      onPress={() => {
        onPress?.();
        context?.close();
      }}
      style={{
        minHeight: POPOVER_ROW,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: ROW_INSET,
        gap: TEXT_AT - ROW_INSET - ICON_BOX,
      }}
    >
      {icon ? <View style={{ width: ICON_BOX, alignItems: 'center' }}>{icon}</View> : null}
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 8 }}>
        <Text style={{ ...typo.body, color: ink }}>{label}</Text>
        {under ? (
          <Text numberOfLines={reason ? undefined : 1} style={{ ...typo.footnote, color: theme.ink2 }}>
            {under}
          </Text>
        ) : null}
      </View>
      {beside ? <Text style={{ ...typo.body, color: theme.ink2 }}>{beside}</Text> : null}
    </Tap>
  );
}

/** One hairline between groups of rows, inset like the text, with 6 pt of air above and below. */
export function PopoverDivider() {
  return (
    <View accessibilityElementsHidden style={{ marginVertical: DIVIDER_AIR }}>
      <Hairline left={ROW_INSET} right={ROW_INSET} />
    </View>
  );
}
