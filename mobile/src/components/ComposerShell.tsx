// The composer's glass box in its two forms, a capsule at rest and a card while it is written in or holds something: one shape that opens and closes in one motion with the keyboard.
import type { ComponentRef, ReactNode, Ref } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';
import { dur, ease } from '../motion';
import { typoScale } from '../typography';
import { Glass } from '../ui/ds/Glass';
import { PAGE_MARGIN, size } from '../ui/ds/tokens';
import { DISC } from './ComposerParts';

/** Both forms have this corner: the capsule's half height, which the card keeps, so the shape grows and does not change kind. */
export const COMPOSER_RADIUS = 28;
/** The discs stand this far from the box's edges in both forms, so they do not move sideways when it opens. */
export const COMPOSER_INSET = 10;
/** The page's edge to the capsule, and to the card. */
export const REST_MARGIN = PAGE_MARGIN;
export const OPEN_MARGIN = 8;
/** The text's place in the card: from its sides, from its top, and above the bar. Measured on Claude for iOS, as the discs are. */
const TEXT_INSET = 16;
const TEXT_TOP = 15;
const TEXT_TO_BAR = 17;
const UNDER_TEXT = TEXT_TO_BAR + DISC + COMPOSER_INSET;
/** The text beside a disc of the capsule starts this far after it. */
const AFTER_DISC = 12;

/** How the box is laid out at this text size: the capsule (`rest`) grows with its one line, with the discs in its middle; `card` is the height of a card with nothing in it yet. */
export function composerSizes(scale: number) {
  const line = typoScale.body.lineHeight * scale;
  const rest = Math.max(size.composer, line + 32);
  return { line, rest, pad: (rest - line) / 2, disc: (rest - DISC) / 2, card: TEXT_TOP + line + UNDER_TEXT };
}

/** How many lines the field shows before it scrolls: six, fewer where the card would take more than 45 % of what the keyboard leaves of the screen. */
export function fieldLines(window: number, line: number, loaded: boolean): number {
  // what the keyboard leaves is 62 % of an iPhone's screen, give or take two; the card is its text, 78 around it, and 68 for what it holds above the text
  const room = window * 0.62 * 0.45 - 78 - (loaded ? 68 : 0);
  return Math.min(6, Math.max(2, Math.floor(room / line)));
}

const MOVES: ('marginLeft' | 'marginRight' | 'marginBottom' | 'paddingTop' | 'paddingBottom')[] = [
  'marginLeft',
  'marginRight',
  'marginBottom',
  'paddingTop',
  'paddingBottom',
];
const morph = {
  transitionProperty: MOVES,
  // the box and the keyboard open and close as one
  transitionDuration: dur.keyboard,
  transitionTimingFunction: cubicBezier(...ease.snap),
};
const fade = { transitionProperty: 'opacity', transitionDuration: dur.base } as const;

export function ComposerShell({
  open,
  boxRef,
  focus,
  tray,
  field,
  start,
  pills,
  end,
  bar,
}: {
  /** The card; false is the capsule. */
  open: boolean;
  boxRef?: Ref<ComponentRef<typeof View>>;
  /** A tap on the box beside the field's own line: it takes the keyboard. */
  focus: () => void;
  /** What the message carries, above its text: quotes, files, skills, what is being got ready. */
  tray?: ReactNode;
  field: ReactNode;
  /** The left end of the bar: +. */
  start?: ReactNode;
  /** Beside it, in the card only. */
  pills?: ReactNode;
  /** The right end of the bar. */
  end?: ReactNode;
  /** In the place of the whole bar: a recording. */
  bar?: ReactNode;
}) {
  const still = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const at = composerSizes(fontScale);
  const move = still ? null : morph;
  const margin = open ? OPEN_MARGIN : REST_MARGIN;
  const beside = COMPOSER_INSET + DISC + AFTER_DISC;
  return (
    <Animated.View ref={boxRef as never} collapsable={false} style={[{ marginLeft: margin, marginRight: margin }, move]}>
      <Glass shape="card" radius={COMPOSER_RADIUS} text style={StyleSheet.absoluteFill} />
      {!!tray && <View style={{ paddingTop: 12, paddingHorizontal: 12, gap: 8 }}>{tray}</View>}
      <Animated.View
        onTouchEnd={focus}
        style={[
          {
            marginLeft: open ? TEXT_INSET : start ? beside : TEXT_INSET,
            marginRight: open ? TEXT_INSET : beside,
            paddingTop: open ? TEXT_TOP : at.pad,
            paddingBottom: open ? UNDER_TEXT : at.pad,
          },
          move,
        ]}
      >
        {field}
      </Animated.View>
      <Animated.View
        pointerEvents="box-none"
        style={[
          {
            position: 'absolute',
            left: COMPOSER_INSET,
            right: COMPOSER_INSET,
            bottom: 0,
            marginBottom: open ? COMPOSER_INSET : at.disc,
            height: DISC,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          },
          move,
        ]}
      >
        {bar ?? (
          <>
            {start}
            {/* there from the start, so opening the card builds nothing; at rest they are neither seen, touched nor read out */}
            <Animated.View
              pointerEvents={open ? 'box-none' : 'none'}
              accessibilityElementsHidden={!open}
              importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
              style={[
                { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: open ? 1 : 0 },
                still ? null : fade,
              ]}
            >
              {pills}
            </Animated.View>
            {end}
          </>
        )}
      </Animated.View>
    </Animated.View>
  );
}
