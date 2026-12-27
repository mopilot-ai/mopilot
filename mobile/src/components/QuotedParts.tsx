// What a message of yours quotes, above its words in the bubble: a file and its lines, the start of the quoted text, and what you wrote about it, each behind the bar every quote has.
import { Text, View } from 'react-native';
import type { QuotedPart } from '../../../shared/quotedContext.mjs';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useTranslation } from '../ui/i18n';

/** The bar beside quoted words. */
export const quoteBar = (color: string) => ({ borderLeftWidth: 3, borderLeftColor: color, paddingLeft: 10 }) as const;
/** How many lines of the quoted text are shown: enough to know it again. */
const LINES = 3;

export function QuotedParts({ parts }: { parts: QuotedPart[] }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View style={{ gap: 8 }}>
      {parts.map((part) => {
        const lines = part.lines && t(/^\d+$/.test(part.lines) ? 'transcript.quotedLine' : 'transcript.quotedLines', { lines: part.lines });
        const where = [part.file, lines].filter(Boolean).join(' · ');
        return (
          <View
            key={JSON.stringify(part)}
            accessible
            accessibilityLabel={t('transcript.quotedSaid', { text: [where, part.text, part.note].filter(Boolean).join('\n') })}
            style={{ ...quoteBar(theme.line), gap: 2 }}
          >
            {!!where && (
              <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...typo.footnoteSemibold, color: theme.ink2 }}>
                {where}
              </Text>
            )}
            {!!part.text && (
              <Text
                numberOfLines={LINES}
                style={{ ...(part.file ? { ...typo.mono, fontFamily: monoFamily() } : typo.body), color: theme.ink2 }}
              >
                {part.text}
              </Text>
            )}
            {!!part.note && <Text style={{ ...typo.body, color: theme.ink }}>{part.note}</Text>}
          </View>
        );
      })}
    </View>
  );
}
