// A page's header row: the round glass control at the left, the title beside it with one quiet line under it, the glass controls at the right; at the accessibility text sizes the words take a row of their own.
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { FADE_BELOW_CONTROLS } from '../ui/ds/Fade';
import { GLASS_SIZE } from '../ui/ds/Glass';
import { PAGE_MARGIN } from '../ui/ds/tokens';
import { useLargeText } from '../useLargeText';

/** The room above and below the controls. */
export const HEADER_PAD = 8;
/** The height of a header whose words fit beside its controls. */
export const HEADER_ROW = GLASS_SIZE + HEADER_PAD * 2;
/** The room a list that runs under the header leaves below it, so the edge effect (which ends 28 below the controls) never washes out its first row. */
export const LIST_GAP = FADE_BELOW_CONTROLS - HEADER_PAD;
/** Between the round control, the words and the controls at the right. */
const GAP = 12;
/** Between the title and its line. */
export const LINE_GAP = 2;
/** How many lines a title may take when it has the page's width to itself. */
const TITLE_LINES_LARGE = 3;

/** `left` is normally a round glass button (Back); `right` one piece of glass. The words begin where `left` ends, or at the page's edge without one. */
export function PageHeader({
  title,
  subtitle,
  left,
  right,
}: {
  title?: string;
  /** The line under the title: words, or a row of its own (a chat's). */
  subtitle?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
}) {
  const theme = useTheme();
  const large = useLargeText();
  const words =
    title || subtitle ? (
      <>
        {!!title && (
          <Text
            accessibilityRole="header"
            numberOfLines={large ? TITLE_LINES_LARGE : 1}
            style={{ ...typo.calloutSemibold, color: theme.ink }}
          >
            {title}
          </Text>
        )}
        {typeof subtitle === 'string' ? (
          <Text numberOfLines={large ? 2 : 1} style={{ ...typo.footnote, color: theme.ink2, marginTop: LINE_GAP }}>
            {subtitle}
          </Text>
        ) : (
          subtitle
        )}
      </>
    ) : null;
  return (
    <View style={{ paddingHorizontal: PAGE_MARGIN, paddingVertical: HEADER_PAD, gap: HEADER_PAD }}>
      <View style={{ minHeight: GLASS_SIZE, flexDirection: 'row', alignItems: 'center', gap: GAP }}>
        {left}
        <View style={{ flex: 1, minWidth: 0 }}>{!large && words}</View>
        {right}
      </View>
      {large && words && <View>{words}</View>}
    </View>
  );
}
