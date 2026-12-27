// A question's answer while it is being made: the options picked, and your own words beside them (several may be picked) or instead of the one (a single choice), as on the Mac.
type Asked = { options?: { label: string }[]; multiSelect?: boolean };
export type QuestionDraft = { picked: string[]; text: string };
export const NOTHING: QuestionDraft = { picked: [], text: '' };

export const picking = (q: Asked, draft: QuestionDraft, label: string): QuestionDraft => ({
  text: draft.text,
  picked: !q.multiSelect
    ? [label]
    : draft.picked.includes(label)
      ? draft.picked.filter((other) => other !== label)
      : [...draft.picked, label],
});

export const saying = (q: Asked, draft: QuestionDraft, text: string): QuestionDraft => ({
  picked: q.multiSelect ? draft.picked : [],
  text,
});

/** The words that are part of the answer. Those an option was picked over are not, and are kept: using the field again brings them back. */
export const wordsOf = (q: Asked, draft: QuestionDraft) => (q.multiSelect || !draft.picked.length ? draft.text : '');

/** The options in their own order, then your words; nothing for a question that was left alone. */
export function answersOf(q: Asked, draft: QuestionDraft): string[] {
  const labels = (Array.isArray(q.options) ? q.options : []).map((option) => option.label).filter((label) => draft.picked.includes(label));
  const words = wordsOf(q, draft).trim();
  return words ? [...labels, words] : labels;
}
