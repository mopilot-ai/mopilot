// A question's or an option's text on a card, with its inline Markdown drawn (lib/questionText.ts).
import { useMemo } from 'react';
import { questionParts, type QuestionPart } from '../../lib/questionText';
import { withKeys } from '../../lib/listKeys';

function draw(parts: QuestionPart[]) {
  return withKeys(parts, (p) => JSON.stringify(p)).map(({ key, item: p }) => {
    if (typeof p === 'string') return p;
    if ('code' in p) return <code key={key}>{p.code}</code>;
    const Mark = p.mark;
    return <Mark key={key}>{draw(p.parts)}</Mark>;
  });
}

export function QuestionText({ text }: { text: string }) {
  const parts = useMemo(() => questionParts(text), [text]);
  return <>{draw(parts)}</>;
}
