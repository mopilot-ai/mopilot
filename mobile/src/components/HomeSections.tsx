// The Chats home's own pieces (design-v2 6.1): a section header with its optional action, the fold rows under a section ("Show more", "Quiet (N)", "Other projects (N)"), the hairline between rows, and the loading skeleton.
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { dur } from '../motion';
import { Hairline } from '../ui/ds/Hairline';
import { Tap } from '../ui/ds/Tap';
import { radii } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { useLargeText } from '../useLargeText';
import { typo } from '../typography';
import { MARK_COLUMN } from './ChatRow';
import { Icon } from './Icon';

/** The page edge, the space above a header and below it (design-v2 section 4). */
export const HOME_EDGE = 16;
const HEADER_ABOVE = 24;
const HEADER_BELOW = 8;

/** A section's header: 13 / 600 ink2, the computer behind a project in 13 / 400, and an accent text action at the right (Review). */
export function SectionTitle({ title, hint, action }: { title: string; hint?: string; action?: { label: string; onPress: () => void } }) {
  const theme = useTheme();
  const large = useLargeText();
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingTop: HEADER_ABOVE,
        paddingBottom: HEADER_BELOW,
        paddingHorizontal: HOME_EDGE,
      }}
    >
      <Text numberOfLines={large ? undefined : 1} style={{ flexShrink: 1, ...typo.footnoteSemibold, color: theme.ink2 }}>
        {title}
        {!!hint && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{`  ${hint}`}</Text>}
      </Text>
      <View style={{ flex: 1 }} />
      {action && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          hitSlop={12}
          style={{ minHeight: 28, justifyContent: 'center' }}
        >
          <Text style={{ ...typo.subheadSemibold, color: theme.accent }}>{action.label}</Text>
        </Tap>
      )}
    </View>
  );
}

/** The hairline between two rows, inset to the page edge. */
export function Separator() {
  return <Hairline left={HOME_EDGE} />;
}

/** The row under a section's chats: "Show 12 more", "Show less", "Quiet (3)" or "Other projects (2)", with a chevron that turns over when it is open. */
/** `of` names the section the row belongs to for a screen reader, which hears it without the header above. */
export function FoldRow({
  label,
  open,
  onPress,
  of,
  disabled = false,
}: {
  label: string;
  open?: boolean;
  onPress: () => void;
  of?: string;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={of ? t('homeList.inSection', { label, name: of }) : label}
      accessibilityState={open === undefined ? undefined : { expanded: open }}
      disabled={disabled}
      onPress={onPress}
      feel="row"
      rowColor={theme.fill}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: HOME_EDGE }}
    >
      <Text style={{ ...typo.subhead, color: theme.ink2 }}>{label}</Text>
      {open !== undefined && <Icon name={open ? 'chevron.up' : 'chevron.down'} glyph={open ? '⌃' : '⌄'} size={12} color={theme.ink2} />}
    </Tap>
  );
}

/** A parent row's fold at the end of its second line: how many sub-chats it has, under the time, and a chevron in the mark column that turns over when they are shown. */
export function FamilyFold({
  count,
  open,
  onPress,
  state,
  disabled = false,
}: {
  count: number;
  open: boolean;
  onPress: () => void;
  /** The family's most urgent state in words, read out after the count. */
  state?: string | null;
  /** While a search shows every family whole, a tap cannot change a fold nobody sees. */
  disabled?: boolean;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={[t(count === 1 ? 'homeList.oneSubChat' : 'homeList.subChats', { n: count }), state].filter(Boolean).join(', ')}
      accessibilityState={{ expanded: open, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        position: 'absolute',
        right: 0,
        bottom: 0,
        minWidth: 64,
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        paddingRight: HOME_EDGE,
      }}
    >
      <Text maxFontSizeMultiplier={1.3} style={{ ...typo.footnote, color: theme.ink2 }}>
        {count}
      </Text>
      <Animated.View
        style={{
          width: MARK_COLUMN,
          alignItems: 'center',
          transform: [{ rotate: open ? '180deg' : '0deg' }],
          transitionProperty: 'transform',
          transitionDuration: dur.snap,
        }}
      >
        <Icon name="chevron.down" glyph="⌄" size={11} color={theme.ink2} />
      </Animated.View>
    </Tap>
  );
}

/** The line down the left of a parent's shown sub-chats. */
export function FamilyLine({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{ position: 'absolute', left: 34, top: 0, bottom: 14, width: 1.5, borderRadius: radii.pill, backgroundColor: theme.line }}
      />
      {children}
    </View>
  );
}

/** Six rows of fill bars while the first list is on its way (no spinner): the title and the fact of each, in the row's own rhythm; VoiceOver hears one "Loading". */
export function SkeletonRows() {
  const theme = useTheme();
  const { t } = useTranslation();
  const widths = [
    [0.58, 0.34],
    [0.42, 0.5],
    [0.66, 0.28],
    [0.5, 0.44],
    [0.36, 0.38],
    [0.62, 0.3],
  ];
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('homeList.loading')}
      accessibilityState={{ busy: true }}
      style={{ paddingTop: HEADER_BELOW }}
    >
      {widths.map(([title, fact], i) => (
        <View key={`bar-${title}-${fact}`}>
          {i > 0 && <Separator />}
          <View style={{ minHeight: 64, justifyContent: 'center', gap: 8, paddingHorizontal: HOME_EDGE }}>
            <View style={{ width: `${title * 100}%`, height: 16, borderRadius: radii.pill, backgroundColor: theme.fill }} />
            <View style={{ width: `${fact * 100}%`, height: 12, borderRadius: radii.pill, backgroundColor: theme.fill }} />
          </View>
        </View>
      ))}
    </View>
  );
}
