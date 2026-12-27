// A calm card for what MoPilot has to say in a chat and is not a failure (an action that could not be read back, a warning a start came with); real failures use ErrorLine.
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { radii, spacing } from '../ui/ds/tokens';

export function Notice({ lead, text }: { /** First words that stand out, e.g. "Stop not confirmed." */ lead?: string; text: string }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{ paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.surface, backgroundColor: theme.fill }}
    >
      <Text style={{ ...typo.subhead, color: theme.ink2 }}>
        {lead ? <Text style={{ ...typo.subheadSemibold, color: theme.ink }}>{lead} </Text> : null}
        {text}
      </Text>
    </View>
  );
}
