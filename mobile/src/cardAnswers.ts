// The answer being made on a card that waits (the question you are at, what is picked and written, a form's values), kept while the app runs: a chat left and opened again, or opened from the quick review, goes on where you were.
import { useEffect, useState } from 'react';
import type { QuestionDraft } from './presentation/questionDraft';
import type { Data } from './presentation/thread';

export type CardAnswers = { step: number; values: Data; drafts: Record<string, QuestionDraft> };
const NONE: CardAnswers = { step: 0, values: {}, drafts: {} };
/** So many cards are kept; past it the one left alone for longest goes. */
export const KEPT_CARDS = 20;
const kept = new Map<string, CardAnswers>();
/** Signed out: nothing one account wrote is there for the next. */
export const forgetCardAnswers = () => kept.clear();

/** `card` is the card's own key and `asked` what it asks, so one asked again in other words starts fresh; without a chat nothing is kept. */
export function useCardAnswers(chatId: string | undefined, card: string, asked: unknown) {
  const place = chatId ? JSON.stringify([chatId, card, asked]) : null;
  const saved = () => (place ? kept.get(place) : undefined) ?? NONE;
  const [own, setOwn] = useState(() => ({ place, answers: saved() }));
  // the card asks something else by now: what was answered belongs to what it asked before
  const answers = own.place === place ? own.answers : saved();
  useEffect(() => {
    if (!place || answers === NONE) return;
    kept.delete(place);
    kept.set(place, answers);
    if (kept.size > KEPT_CARDS) kept.delete(kept.keys().next().value as string);
  }, [place, answers]);
  return {
    ...answers,
    change: (next: (now: CardAnswers) => Partial<CardAnswers>) =>
      setOwn((was) => {
        const now = was.place === place ? was.answers : saved();
        return { place, answers: { ...now, ...next(now) } };
      }),
    /** The computer took the answer: it is not kept any longer. */
    sent: () => void (place && kept.delete(place)),
  };
}
