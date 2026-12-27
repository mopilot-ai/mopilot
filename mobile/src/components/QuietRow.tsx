// A quiet line of the transcript that opens something: its words on one line, cut when they are long (three at the large text sizes), an end that never is, and a small chevron. What the agent did and what MoPilot itself wrote are drawn with it.
import { type ReactNode, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { spacing } from '../ui/ds/tokens';
import { useLargeText } from '../useLargeText';
import { BottomSheet } from './BottomSheet';
import { Icon } from './Icon';
import { OnFirstOpen } from './OnFirstOpen';

/** The row's height, and what makes it a full target: the rows above and below it are text. */
export const QUIET_ROW = 28;
const REACH = 8;

export function QuietRow({
  line,
  end,
  bad = false,
  label = line,
  busy = false,
  onPress,
}: {
  line: string;
  /** What ends the line and is never cut: what failed, how long it has been. */
  end?: ReactNode;
  /** The line says that something did not work. */
  bad?: boolean;
  /** What a screen reader says. */
  label?: string;
  busy?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const large = useLargeText();
  return (
    <View style={{ flexDirection: 'row', marginBottom: 4 }}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ busy }}
        onPress={onPress}
        hitSlop={REACH}
        style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', minHeight: QUIET_ROW }}
      >
        <Text numberOfLines={large ? 3 : 1} style={{ ...typo.subhead, color: bad ? theme.bad : theme.ink2, flexShrink: 1 }}>
          {line}
        </Text>
        {end}
        <View accessibilityElementsHidden importantForAccessibility="no" style={{ marginLeft: 4 }}>
          <Icon name="chevron.right" glyph="›" size={11} color={theme.ink2} />
        </View>
      </Tap>
    </View>
  );
}

/** What MoPilot itself wrote into the chat (a routine's report, a session's message): its title, and its words on a tap. */
export function AuthoredLine({ title, body }: { title: string; body: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <QuietRow line={title} label={`MoPilot: ${title}`} onPress={() => setOpen(true)} />
      <OnFirstOpen open={open}>
        <BottomSheet open={open} title={title} onClose={() => setOpen(false)}>
          <Text selectable style={{ ...typo.subhead, color: theme.ink, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }}>
            {body || title}
          </Text>
        </BottomSheet>
      </OnFirstOpen>
    </>
  );
}
