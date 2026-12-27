// The cards in a chat's transcript: an approval as Claude's card (or the quiet line it leaves once answered), a closed plan as a row that reopens it, anything else as the request card.
import { Text, View } from 'react-native';
import { monoFamily } from '../fonts';
import { receiptLine } from '../presentation/receipts';
import type { useCards } from '../remote/useCards';
import { useTheme } from '../theme';
import { ApprovalCard, isApproval } from './ApprovalCard';
import { Icon } from './Icon';
import { PlanReminder } from './PlanSheet';
import { cardKey, RequestCard, type CardData } from './RequestCard';
import { WaitingCard } from './WaitingCard';
import { RiskNote } from './RiskNote';
import { splitApprovalRisk } from '../presentation/approvalRisk';
import { typo } from '../typography';
import { approvalStack, type Stack } from './approvalCardModel';

/** An answered approval: a check (or a cross for a refusal), where and how it was answered, and the command in mono (else the question). */
export function ResolvedApproval({ card, choice, by }: { card: CardData; choice?: string; by: 'phone' | 'mac' }) {
  const theme = useTheme();
  const refused = !!choice && !!card.choices?.some((c) => c.deny && c.label === choice);
  const words = receiptLine({ by, choice });
  // the action alone in mono; a tainted turn's reason is one quiet line under it
  const risk = card.detail ? splitApprovalRisk(card.detail) : null;
  const what = risk?.action || card.title;
  return (
    <View accessible accessibilityLabel={`${words}: ${what}`} style={{ gap: 2, paddingTop: 5, paddingBottom: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={refused ? 'xmark' : 'checkmark'} glyph={refused ? '✕' : '✓'} size={14} color={theme.ink2} />
        <Text style={{ flex: 1, ...typo.subhead, color: theme.ink2 }}>{words}</Text>
      </View>
      <Text
        numberOfLines={1}
        style={{
          ...(card.detail ? typo.footnote : typo.subhead),
          fontFamily: card.detail ? monoFamily() : undefined,
          color: theme.ink2,
          paddingLeft: 22,
        }}
      >
        {what}
      </Text>
      {!!risk && <RiskNote risk={risk} quiet indent={22} />}
    </View>
  );
}

/** A card waiting behind the one that is up: one grey line, so the card above never moves under the thumb. */
export function NextLine({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink2, paddingHorizontal: 4, paddingBottom: 10 }}>
      {text}
    </Text>
  );
}

/** `held`: the chat is not read over the present connection yet, so no card sends an answer. */
export function ChatCards({ cards, chatId, held = false }: { cards: ReturnType<typeof useCards>; chatId?: string; held?: boolean }) {
  // several approvals: one card at a time, the oldest first; the others are one line each until their turn
  const stack = approvalStack(
    cards.shown.filter((c) => isApproval(c) && c.where !== 'mac-only'),
    (k) => k in cards.settled,
  );
  return <>{cards.shown.map((card) => drawCard(cards, card, cardKey(card), stack, held, chatId))}</>;
}

function drawCard(cards: ReturnType<typeof useCards>, card: CardData, key: string, stack: Stack, held: boolean, chatId?: string) {
  if (card.where === 'mac-only') return <WaitingCard key={key} card={card} />;
  if (cards.isOpenPlan(card))
    return cards.closedPlans.includes(key) ? <PlanReminder key={key} card={card} open={() => cards.openPlan(card)} /> : null;
  const answered = key in cards.settled;
  if (isApproval(card)) {
    if (answered)
      return <ResolvedApproval key={key} card={card} by={cards.receipts[key]?.by ?? 'mac'} choice={cards.receipts[key]?.choice} />;
    if (key in stack.next) return <NextLine key={key} text={stack.next[key] as string} />;
    return (
      <ApprovalCard
        key={key}
        card={card}
        position={stack.position}
        held={held}
        answer={(choice) => cards.answerCard(card, choice)}
        comment={cards.comment}
      />
    );
  }
  return (
    <RequestCard
      key={key}
      card={card}
      chatId={chatId}
      answered={answered}
      receipt={cards.receipts[key]}
      held={held}
      answer={(choice, values) => cards.answerCard(card, choice, values)}
    />
  );
}
