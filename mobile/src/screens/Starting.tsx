// The chat's page while the computer has not yet said which chat Start made: your message, the quiet "Starting…" line, what there is to say of the connection, and Back (which leaves the start to finish on its own).
import { ScrollView, Text, View } from 'react-native';
import { ThinkingDots } from '../components/Motion';
import { PageBack } from '../components/FirstRunParts';
import { PageHeader } from '../components/PageHeader';
import { SentBubble } from '../components/SentBubble';
import { useStyles } from '../components/ui';
import { useMacLine } from '../macLink';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useHardwareBack } from '../useHardwareBack';

export function Starting({ text, pictures, back }: { text: string; pictures?: string[]; back: () => void }) {
  const styles = useStyles();
  const theme = useTheme();
  const { t } = useTranslation();
  const line = useMacLine();
  useHardwareBack(back, true);
  return (
    <View style={styles.page}>
      <PageHeader subtitle={line ?? undefined} left={<PageBack onPress={back} />} />
      <ScrollView contentContainerStyle={[styles.body, { padding: 16, gap: 8 }]}>
        <SentBubble id="starting" text={text} pictures={pictures} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ThinkingDots color={theme.ink2} />
          <Text accessibilityLiveRegion="polite" style={{ ...typo.footnote, color: theme.ink2 }}>
            {t('firstRun.newChat.starting')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
