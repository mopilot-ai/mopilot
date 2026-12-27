// "Archived" with Undo at the foot of the home, for a few seconds after a chat was archived on this phone (design gate E7): the phone has no list of archived chats, so a wrong tap could otherwise only be put right at the computer.
import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';
import { dur, ease } from '../motion';
import { explain, type Owned } from '../remote/client';
import { restoreChat } from '../remote/controls';
import { useScreenReader } from '../remote/useScreenReader';
import { smallStore } from '../smallStore';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Glass } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { useTranslation } from '../ui/i18n';

/** The chat archived last on this phone and the computer it is on, until it is brought back or its time is over; `failed` is why bringing it back did not work. */
export const lastArchived = smallStore<{ chatId: string; pair: string | null; failed?: string } | null>(null);

/** How long it stands; a person who listens to the screen needs longer to reach it. */
export const UNDO_MS = 5000;
export const UNDO_SPOKEN_MS = 30_000;
/** How far its words grow with the text size: past this they no longer fit one line of the narrowest phone. */
const WORDS_SCALE_MAX = 1.6;

/** It rises into its place; the glass itself is never faded in (see Glass). */
const rise = {
  animationName: { from: { transform: [{ translateY: 24 }, { scale: 0.9 }] }, to: { transform: [{ translateY: 0 }, { scale: 1 }] } },
  animationDuration: dur.base,
  animationTimingFunction: cubicBezier(...ease.enter),
};

/** `request` and `pair`: the way to the computer whose chats the home shows; `changed`: a chat came back, so the list is read again. */
export function UndoArchive({ request, pair, changed }: { request: Owned; pair: string | null; changed: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const still = useReducedMotion();
  const spoken = useScreenReader();
  const held = useSyncExternalStore(lastArchived.subscribe, lastArchived.get, lastArchived.get);
  // a chat of another computer cannot be brought back through this one
  const chat = held?.pair === pair ? held : null;
  const words = chat && (chat.failed ?? t('homeList.archived'));
  useEffect(() => {
    // each chat is said, also when the words are those of the one before it
    if (chat && words) AccessibilityInfo.announceForAccessibility(words);
  }, [chat, words]);
  useEffect(() => {
    // the computer was changed: its line does not stand there again on the way back
    if (!chat) return lastArchived.set(null);
    const over = setTimeout(() => lastArchived.set(null), spoken ? UNDO_SPOKEN_MS : UNDO_MS);
    return () => clearTimeout(over);
  }, [chat, spoken]);
  if (!chat) return null;
  // the tap is answered at once: the line goes, and comes back only to say that it did not work
  const undo = async () => {
    lastArchived.set(null);
    try {
      await restoreChat(request, chat.chatId);
      changed();
    } catch (e) {
      // the line may be another chat's by now, which still has its own Undo
      if (!lastArchived.get()) lastArchived.set({ ...chat, failed: explain(e) });
    }
  };
  return (
    <Animated.View key={chat.chatId} style={still ? null : (rise as object)}>
      <Glass shape="capsule" text style={{ paddingLeft: 20, paddingRight: 8 }}>
        <Text maxFontSizeMultiplier={WORDS_SCALE_MAX} style={{ flexShrink: 1, ...typo.subhead, color: theme.ink }}>
          {words}
        </Text>
        <Tap
          accessibilityRole="button"
          accessibilityLabel={t('homeList.undo')}
          onPress={() => void undo()}
          style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}
        >
          <Text maxFontSizeMultiplier={WORDS_SCALE_MAX} style={{ ...typo.subheadSemibold, color: theme.accent }}>
            {t('homeList.undo')}
          </Text>
        </Tap>
      </Glass>
    </Animated.View>
  );
}
