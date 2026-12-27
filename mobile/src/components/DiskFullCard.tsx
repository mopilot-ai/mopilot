// The Chats home's full-disk state (design-v2 6.1): a fill card at the top that says what is true ("This iPhone is out of space") and opens Settings, instead of SQLite's "Error code 14".
import { Linking, Text, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { NO_ROOM_LINE } from '../relayRefused';

/** Whether an error line is the full-disk line (the home's caller decides with this when it passes `storageFull`). */
export const isOutOfSpace = (line: string | null | undefined): boolean => line === NO_ROOM_LINE;

const RADIUS = 20;

export function DiskFullCard() {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View
      accessibilityRole="alert"
      style={{ marginHorizontal: 16, marginTop: 16, padding: 16, gap: 4, borderRadius: RADIUS, backgroundColor: theme.fill }}
    >
      <Text style={{ ...typo.calloutSemibold, color: theme.ink }}>{t('homeList.fullTitle')}</Text>
      <Text style={{ ...typo.subhead, color: theme.ink2 }}>{t('homeList.fullBody')}</Text>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={t('homeList.openSettings')}
        onPress={() => void Linking.openSettings().catch(() => undefined)}
        style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}
      >
        <Text style={{ ...typo.subheadSemibold, color: theme.accent }}>{t('homeList.openSettings')}</Text>
      </Tap>
    </View>
  );
}
