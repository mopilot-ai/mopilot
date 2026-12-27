// A plan waiting for approval as a bottom sheet over the chat; closing it leaves a row in the chat that reopens it.
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSheetRide } from '../chat/useSheetRide';
import { radii } from '../ui/ds/tokens';
import { Tap } from '../ui/ds/Tap';
import { cardKey, RequestCard, type CardData } from './RequestCard';
import { CardButton, CardTitle } from './QuestionStep';
import { typo } from '../typography';
import { selectableText } from '../presentation/replyText';
import type { Data } from '../presentation/thread';
import type { useCards } from '../remote/useCards';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';

export function PlanSheet({
  card,
  answer,
  open,
  close,
  held,
}: {
  card: CardData;
  answer: (key: string, values?: Data) => Promise<boolean>;
  /** Closed, the sheet stays mounted but hidden, so what the card holds (an answer on its way, a choice picked) is not lost. */
  open: boolean;
  close: () => void;
  /** Nothing is sent from it yet (RequestCard). */
  held?: boolean;
}) {
  const theme = useTheme();
  useHardwareBack(close, open);
  // its "Your answer" and "Ask for changes" fields sit over a chat that owns the keyboard: the sheet rides above it by itself
  const ride = useSheetRide();
  return (
    <Animated.View
      // the whole overlay is the modal view, so the chat behind it is hidden from a screen reader and the scrim stays reachable
      accessibilityViewIsModal
      style={[
        { display: open ? 'flex' : 'none', position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end' },
        ride,
      ]}
    >
      <Tap
        accessibilityRole="button"
        accessibilityLabel="Close plan"
        onPress={close}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.scrim }}
      />
      <View
        style={{
          backgroundColor: theme.sheet,
          borderTopLeftRadius: radii.composer,
          borderTopRightRadius: radii.composer,
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 28,
          maxHeight: '80%',
        }}
      >
        <View
          style={{
            alignSelf: 'center',
            width: 36,
            height: 5,
            borderRadius: radii.pill,
            backgroundColor: theme.ink3,
            opacity: 0.4,
            marginBottom: 10,
          }}
        />
        <RequestCard sticky card={card} answer={answer} held={held} />
      </View>
    </Animated.View>
  );
}

/** More than five lines of a plan ever hold: a long plan is not read whole for its first lines. */
const FIRST_WORDS = 1500;

/** What stays in the chat once the sheet is closed: the plan is still waiting, and one tap reads it again. */
export function PlanReminder({ card, open }: { card: CardData; open: () => void }) {
  const theme = useTheme();
  const text = card.plan?.text;
  const words = useMemo(() => (text ? selectableText(text.slice(0, FIRST_WORDS)) : ''), [text]);
  return (
    <View style={{ backgroundColor: theme.fill, borderRadius: radii.surface, padding: 16, gap: 12, marginTop: 6, marginBottom: 14 }}>
      <CardTitle title={card.title} />
      {/* the first five lines of the plan; the rest is read in the sheet */}
      {!!words && (
        <Text numberOfLines={5} style={{ ...typo.subhead, color: theme.ink2 }}>
          {words}
        </Text>
      )}
      <View style={{ flexDirection: 'row' }}>
        <CardButton primary title="Review plan" onPress={open} />
      </View>
    </View>
  );
}

/** The open plan of a chat's cards as its sheet: shut while its changes are asked for in the field, and answered through the chat's own cards. */
export function ChatPlanSheet({ cards, held }: { cards: ReturnType<typeof useCards>; held?: boolean }) {
  const plan = cards.sheetPlan;
  if (!plan) return null;
  return (
    <PlanSheet
      key={cardKey(plan)}
      open={!cards.closedPlans.includes(cardKey(plan))}
      card={plan}
      held={held}
      answer={(key, values) => cards.answerCard(plan, key, values)}
      close={() => cards.closePlan(plan)}
    />
  );
}
