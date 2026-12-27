// The new-chat capsule at the bottom of the Chats home (design-v2 6.1): 56 high, "Start a new chat" and an ink disc with the pencil; it is there from the first frame in every state and a tap anywhere on it opens the new chat.
import { Text, View } from 'react-native';
import { Glass } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Icon } from './Icon';

/** The capsule's height, and the disc inside it (the composer's measures, design gate G2). */
export const CAPSULE_HEIGHT = 56;
const DISC = 36;
const DISC_INSET = 10;
const TEXT_INSET = 24;
/** How far its words grow with the text size: past this they no longer fit the narrowest phone. */
const WORDS_SCALE_MAX = 2;

export function NewChatCapsule({ open }: { open: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={t('homeList.startNewChat')}
      onPress={open}
      feel="none"
      style={{ height: CAPSULE_HEIGHT }}
    >
      <Glass shape="capsule" size={CAPSULE_HEIGHT} text style={{ paddingLeft: TEXT_INSET, paddingRight: DISC_INSET }}>
        <Text numberOfLines={1} maxFontSizeMultiplier={WORDS_SCALE_MAX} style={{ flex: 1, ...typo.body, color: theme.ink3 }}>
          {t('homeList.startNewChat')}
        </Text>
        <View
          style={{
            width: DISC,
            height: DISC,
            borderRadius: DISC / 2,
            backgroundColor: theme.ink,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="pencil" glyph="✎" size={18} weight="medium" color={theme.bg} />
        </View>
      </Glass>
    </Tap>
  );
}
