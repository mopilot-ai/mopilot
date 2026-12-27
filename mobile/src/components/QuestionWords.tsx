// A question's or an option's words on a card with their inline marks drawn (code, bold, italic, struck out), never as raw Markdown.
import { Text, type TextStyle } from 'react-native';
import { questionParts, type QuestionPart } from '../../../shared/questionText.mjs';
import { monoFamily } from '../fonts';
import { typoWeight } from '../typography';

const MARKS: Record<'strong' | 'em' | 'del', TextStyle> = {
  strong: { fontWeight: typoWeight.semibold },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through' },
};

/** `from`: where the first part stands in the whole question, which names each part. */
const draw = (parts: QuestionPart[], from = '') =>
  parts.map((part, at) => {
    if (typeof part === 'string') return part;
    const place = `${from}${at}.`;
    return 'code' in part ? (
      <Text key={place} style={{ fontFamily: monoFamily() }}>
        {part.code}
      </Text>
    ) : (
      <Text key={place} style={MARKS[part.mark]}>
        {draw(part.parts, place)}
      </Text>
    );
  });

/** Inside a <Text>, which gives the size and the colour. */
export const QuestionWords = ({ text }: { text: string }) => <>{draw(questionParts(text))}</>;
