// The Needs-you quick review: the cards one waiting chat asks, answered in a native sheet over the list, so several chats can be cleared without opening each. Only what the computer offers can be chosen; nothing here widens a permission.
import { radii } from '../ui/ds/tokens';
import { useEffect } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { MobileRuntime } from '../contracts';
import { asksForChanges, cardKey, RequestCard } from './RequestCard';
import { ApprovalCard, isApproval } from './ApprovalCard';
import { Notice } from './Notice';
import { ErrorLine, useStyles } from './ui';
import { GlassButton } from '../ui/ds/Glass';
import { Icon } from './Icon';
import { Tap } from '../ui/ds/Tap';
import { advanceDelay } from './approvalCardModel';
import { unconfirmedNotice } from '../remote/unconfirmed';
import { useChatCards } from '../remote/useChatCards';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';
import { typo } from '../typography';
import { useKeyboardLift } from '../useKeyboardLift';
import { useLargeText } from '../useLargeText';

/** A 48 pt pill at the foot of the walk: on the fill, or in ink when it is the one next step. */
function FooterButton({ title, onPress, primary = false }: { title: string; onPress: () => void; primary?: boolean }) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 48,
        borderRadius: radii.floating,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? theme.btn : theme.fill,
      }}
    >
      <Text style={{ ...typo.calloutSemibold, color: primary ? theme.btnInk : theme.ink }}>{title}</Text>
    </Tap>
  );
}

export function ReviewSheet({
  runtime,
  chatId,
  title,
  subtitle,
  position,
  next,
  openChat,
  askChanges,
  close,
}: {
  runtime: MobileRuntime;
  chatId: string;
  title: string;
  subtitle?: string;
  /** "1 of 3": where this chat is among those waiting. */
  position?: string;
  /** The next waiting chat, when there is one. */
  next?: () => void;
  openChat: () => void;
  /** A plan's "Ask for changes", with that card's key: the chat opens asking what should change, which a sheet with no field cannot do; absent, the refusal is sent from here. */
  askChanges?: (card: string) => void;
  close: () => void;
}) {
  const theme = useTheme();
  useHardwareBack(close);
  const styles = useStyles();
  const review = useChatCards(runtime, chatId);
  // at a large text size the footer's buttons would take half the sheet and hide the card's choices behind them: they scroll with the card instead
  const large = useLargeText();
  // a native sheet sits outside the app frame's keyboard avoidance: typing in a question's field must not leave its buttons under the keyboard
  const lift = useKeyboardLift();
  // the sheet's own padding when no keyboard is up, else the keyboard's reach
  const ride = useAnimatedStyle(() => ({ paddingBottom: Math.max(lift.value, 28) }));
  // an answered chat moves the walk on by itself (after an answer elsewhere, long enough to read it); the last chat waits for "Done"
  const delay = review.loaded && next ? advanceDelay(review.waiting, Object.values(review.receipts)) : null;
  useEffect(() => {
    if (delay === null || !next) return;
    const timer = setTimeout(next, delay);
    return () => clearTimeout(timer);
  }, [delay, next]);
  const footer = (
    <View style={{ gap: 8 }}>
      {review.waiting === 0 &&
        review.loaded &&
        (next ? <FooterButton primary title="Next chat" onPress={next} /> : <FooterButton primary title="Done" onPress={close} />)}
      <View style={{ flexDirection: large ? 'column' : 'row', gap: 8 }}>
        {!!review.error && <FooterButton title="Try again" onPress={review.reload} />}
        <FooterButton title="Open chat" onPress={openChat} />
        {review.waiting > 0 && <FooterButton title={next ? 'Later' : 'Close'} onPress={next ?? close} />}
      </View>
    </View>
  );
  return (
    // a native form sheet over the list holds it (its grabber and swipe down are the system's)
    <Animated.View style={[{ flex: 1, paddingHorizontal: 16, paddingTop: 12, gap: 16, backgroundColor: theme.bg }, ride]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <GlassButton label="Close review" onPress={close}>
          <Icon name="xmark" glyph="✕" size={20} />
        </GlassButton>
        {!!position && <Text style={{ ...typo.subheadSemibold, color: theme.ink2, paddingRight: 12 }}>{position}</Text>}
      </View>
      <View style={{ gap: 4 }}>
        {!!subtitle && <Text style={{ ...typo.footnoteSemibold, color: theme.ink2 }}>{subtitle}</Text>}
        <Text accessibilityRole="header" numberOfLines={3} style={{ ...typo.title2Semibold, color: theme.ink }}>
          {title}
        </Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ gap: 14 }}>
        {!review.loaded && !review.error && (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            Loading…
          </Text>
        )}
        {review.loaded && review.cards.length === 0 && <Text style={styles.muted}>Nothing is waiting for you in this chat now.</Text>}
        <ErrorLine text={review.error ?? review.answerError} />
        {review.unconfirmed && <Notice {...unconfirmedNotice('answer')} />}
        {review.cards.map((card) =>
          isApproval(card) && card.where !== 'mac-only' && !review.receipts[cardKey(card)] ? (
            // an approval is the same card as in the chat; "Deny with comment" opens the chat, where the words are typed
            <ApprovalCard key={cardKey(card)} card={card} answer={(key) => review.answer(card, key, {})} comment={openChat} />
          ) : (
            <RequestCard
              key={cardKey(card)}
              card={card}
              chatId={chatId}
              receipt={review.receipts[cardKey(card)] ?? null}
              answer={(key, values) =>
                askChanges && asksForChanges(card, key)
                  ? (askChanges(cardKey(card)), Promise.resolve(false))
                  : review.answer(card, key, values)
              }
            />
          ),
        )}
        {large && footer}
      </ScrollView>
      {!large && footer}
    </Animated.View>
  );
}
