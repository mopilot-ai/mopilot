// The words of your own message: plain text, or, when it starts with a quote (a Reply on a selection, #4837), the quote as a quote block above what you wrote.
import { Text, View } from 'react-native';
import { quotedWords, splitQuote } from '../../../shared/quotedReply.mjs';
import { Tap } from '../ui/ds/Tap';
import { useQuoteJump } from './QuoteJumps';
import { useTheme } from '../theme';
import { LinkedText } from './LinkedText';
import { typo } from '../typography';

export function UserText({ text, label, a11y }: { text: string; label: string; a11y?: object }) {
  const theme = useTheme();
  const jump = useQuoteJump();
  const split = splitQuote(text);
  const bar = { borderLeftWidth: 3, borderLeftColor: theme.line, paddingLeft: 10 };
  const quoted = (words: string) => <Text style={{ ...typo.body, color: theme.ink2 }}>{words}</Text>;
  if (!split)
    return (
      <Text accessibilityLabel={label} {...a11y} style={{ ...typo.body, color: theme.ink }}>
        <LinkedText text={text} color={theme.info} />
      </Text>
    );
  return (
    // with quotes to tap, the bubble is not one element: each quote is its own
    <View accessible={!jump} accessibilityLabel={jump ? undefined : label} {...(!jump ? a11y : {})}>
      {jump ? (
        // each quote of a stack goes to its own source (the same words twice are one)
        [...new Set(quotedWords(text))].map((words, index) => (
          <Tap
            key={words}
            feel="row"
            accessibilityRole="button"
            accessibilityLabel={`Show quoted message: ${words}`}
            {...(!split.rest && index === 0 ? a11y : {})}
            onPress={() => jump(words)}
            style={{ ...bar, marginBottom: 8 }}
          >
            {quoted(words)}
          </Tap>
        ))
      ) : (
        <View style={{ ...bar, marginBottom: split.rest ? 8 : 0 }}>{quoted(split.quote)}</View>
      )}
      {!!split.rest && (
        <Text
          accessible={jump ? true : undefined}
          accessibilityLabel={jump ? label : undefined}
          {...(jump ? a11y : {})}
          style={{ ...typo.body, color: theme.ink }}
        >
          <LinkedText text={split.rest} color={theme.info} />
        </Text>
      )}
    </View>
  );
}
