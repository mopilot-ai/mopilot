// One line at the top of the composer's card: what is being got ready (with a way to stop it), or why something could not be added or heard (with a way to put it away).
import { ActivityIndicator, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { t } from '../ui/i18n';
import { Icon } from './Icon';

export type NoteAction = { label: string; onPress: () => void };

export function ComposerNote({
  text,
  progress,
  busy = false,
  bad = false,
  action,
  dismiss,
}: {
  text: string;
  /** How far it is (0 to 1): drawn after the words, and a value for a screen reader, which is not told every step. */
  progress?: number;
  busy?: boolean;
  bad?: boolean;
  action?: NoteAction;
  /** Puts the line away. */
  dismiss?: () => void;
}) {
  const theme = useTheme();
  const percent = progress === undefined ? null : Math.round(progress * 100);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingLeft: 4 }}>
      {busy && <ActivityIndicator size="small" color={theme.ink2} />}
      <Text
        accessibilityLiveRegion="polite"
        accessibilityLabel={text}
        accessibilityValue={percent === null ? undefined : { text: `${percent}%` }}
        style={{ ...typo.footnote, color: bad ? theme.bad : theme.ink2, flex: 1 }}
      >
        {percent === null ? text : `${text} ${percent}%`}
      </Text>
      {action && (
        <Tap accessibilityRole="button" accessibilityLabel={action.label} hitSlop={12} onPress={action.onPress}>
          <Text style={{ ...typo.footnoteSemibold, color: theme.accent }}>{action.label}</Text>
        </Tap>
      )}
      {dismiss && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={t('composer.closeNote')}
          hitSlop={8}
          onPress={dismiss}
          style={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="xmark" glyph="×" size={12} color={theme.ink2} />
        </Tap>
      )}
    </View>
  );
}
