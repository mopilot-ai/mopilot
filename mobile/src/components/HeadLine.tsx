// The line under a chat's title: the agent, the computer and the folder, or after a small dot what is wrong with the connection; a tap opens the page of the computer the chat runs on.
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { useLargeText } from '../useLargeText';
import { LINE_GAP } from './PageHeader';

/** The dot before a state. */
const DOT = 6;
/** The title over the line opens the same page: the target reaches up over it, and a little below. */
const REACH = { top: 24, bottom: 6 } as const;

export function HeadLine({
  text,
  state = false,
  place,
  onPress,
}: {
  text: string;
  /** The words say what is wrong, not who runs the chat: they get the dot. */
  state?: boolean;
  /** What a screen reader adds: where the chat runs, and how that computer is. */
  place: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const large = useLargeText();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`${text}. ${place}`}
      accessibilityLiveRegion="polite"
      onPress={onPress}
      hitSlop={REACH}
      style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: DOT, marginTop: LINE_GAP }}
    >
      {state && <View style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: theme.ink2 }} />}
      <Text numberOfLines={large ? 2 : 1} style={{ ...typo.footnote, color: theme.ink2, flexShrink: 1 }}>
        {text}
      </Text>
    </Tap>
  );
}
