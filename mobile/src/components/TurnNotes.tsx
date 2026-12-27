// What MoPilot itself says between the messages of a chat: a usage limit that was reached, a turn that stopped and why, a quiet note. The button that goes with them is under the last message (TurnEnd.tsx).
import { Text, View } from 'react-native';
import { turnFailure } from '../presentation/turnFailure';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { radii, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { clockWords } from '../ui/settings/usageSheet';

/** A plan's limit ended the turn. The line keeps its height for as long as the chat is there, whether or not the computer named the time. */
export function LimitNote({ resetsAt }: { resetsAt?: number }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const now = Date.now();
  const ahead = resetsAt !== undefined && resetsAt > now;
  return (
    <View
      accessible
      accessibilityRole="alert"
      style={{ backgroundColor: theme.fill, borderRadius: radii.surface, padding: spacing.lg, gap: 2, marginBottom: 4 }}
    >
      <Text style={{ ...typo.subheadSemibold, color: theme.ink }}>{t('transcript.limitReached')}</Text>
      <Text style={{ ...typo.subhead, color: theme.ink2 }}>
        {ahead ? t('transcript.limitResets', { at: clockWords(resetsAt, now) }) : t('transcript.limitOther')}
      </Text>
    </View>
  );
}

/** A turn that stopped on an error: who stopped, and why in words a person can act on. */
export function StoppedNote({ title, reason }: { title: string; reason: string | null }) {
  const theme = useTheme();
  return (
    <View accessible accessibilityRole="alert" style={{ gap: 2, paddingVertical: 4 }}>
      <Text style={{ ...typo.subheadSemibold, color: theme.bad }}>{title}</Text>
      {!!reason && <Text style={{ ...typo.subhead, color: theme.ink2 }}>{reason}</Text>}
    </View>
  );
}

/** The error a machine's turn ended with, as its row of the transcript: which agent it was then is not said in it, and the one the chat runs on now may be another. */
export function FailureNote({ text }: { text: string }) {
  const { t } = useTranslation();
  return <StoppedNote title={t('transcript.stopped', { agent: t('transcript.theAgent') })} reason={turnFailure(text).reason} />;
}

/** A note of MoPilot's: smaller and quieter than the words around it. */
export function QuietNote({ text }: { text: string }) {
  const theme = useTheme();
  return <Text style={{ ...typo.footnote, color: theme.ink2, paddingVertical: 4 }}>{text}</Text>;
}
