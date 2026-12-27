// Claude for iOS's floating controls: 44 pt glass capsules in the header and footer, the New chat capsule, and outlined chips; all drawn with the design system's glass.
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { Glass, useNativePress } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { typo } from '../typography';

/** The height of the New chat capsule, the same as the composer's capsule. */
export const CAPSULE_HEIGHT = 56;

/** The capsule at the bottom of a list ("New chat", "New task"): a glyph and a title on the glass that carries text. */
export function Capsule({
  title,
  icon,
  onPress,
  disabled = false,
}: {
  title: string;
  icon?: ReactNode;
  onPress: () => void;
  /** held while another action runs: dimmed and not pressable */
  disabled?: boolean;
}) {
  const theme = useTheme();
  const native = useNativePress();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      feel={native ? 'none' : 'dim'}
      onPress={onPress}
      style={[{ opacity: disabled ? 0.45 : 1 }]}
    >
      <Glass shape="capsule" size={CAPSULE_HEIGHT} text interactive style={{ paddingHorizontal: 20, gap: 8 }}>
        {icon}
        <Text style={{ ...typo.callout, color: theme.ink }}>{title}</Text>
      </Glass>
    </Tap>
  );
}

/** A 40 pt outlined chip above a composer (agent, computer, project): a glyph, a value, tap to change it. */
export function Chip({
  label,
  value,
  icon,
  onPress,
  missing = false,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  onPress: () => void;
  /** What the chip asks for is not chosen yet (a Host's folder): outlined in amber so it reads as the thing still to do (the words keep the ink that passes contrast). */
  missing?: boolean;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      hitSlop={2}
      onPress={onPress}
      style={[
        {
          minHeight: 40,
          borderRadius: 20,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 7,
          borderWidth: 1,
          borderColor: missing ? theme.amber : theme.line,
          backgroundColor: theme.bg,
        },
      ]}
    >
      {icon}
      <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink }}>
        {value}
      </Text>
    </Tap>
  );
}
