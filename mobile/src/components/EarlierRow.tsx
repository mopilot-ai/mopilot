// The row above a chat's first message: a quiet centred line that loads earlier messages (on a tap, or by itself as the reader nears it). It keeps its height whatever it says, and it is always there: the list holds its place by the row after it.
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { MIN_TARGET, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';

export function EarlierRow({
  more,
  omitted,
  busy,
  error,
  load,
}: {
  /** false once the oldest message is in: the row is then empty */
  more: boolean;
  /** the Mac keeps the earlier messages itself (it has no page to send) */
  omitted: boolean;
  busy: boolean;
  error: string | null;
  load: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const quiet = { ...typo.footnote, color: theme.ink2, textAlign: 'center' } as const;
  const box = { minHeight: MIN_TARGET, justifyContent: 'center', paddingHorizontal: spacing.lg } as const;
  if (!more) return <View style={box}>{omitted && <Text style={quiet}>{t('transcript.earlierThere')}</Text>}</View>;
  const failed = !busy && !!error;
  const words = failed ? t('transcript.noEarlier') : busy ? t('transcript.loadingEarlier') : t('transcript.loadEarlier');
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={failed ? `${words}. ${t('transcript.retry')}` : words}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={load}
      style={box}
    >
      <Text style={quiet}>
        {words}
        {failed && <Text style={{ ...typo.footnoteSemibold, color: theme.accent }}>{`  ${t('transcript.retry')}`}</Text>}
      </Text>
    </Tap>
  );
}
