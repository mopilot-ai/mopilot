// A code block as native text (plan R7): lowlight segments coloured from the theme, scrolling sideways, one VoiceOver stop for the code and a Copy button beside it.
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { highlightMobileCode, type MobileSyntaxTokenKind } from '../../../vendor/orca/render/markdown/syntax';
import { say, type RenderActions, type RenderStrings, type RenderTheme } from './contract';
import { Tap } from '../ds/Tap';
import { Sideways } from './Sideways';

/** How long Copy reads "Copied" after a tap. */
const COPIED_MS = 1500;
/** A line this long is shown as it is: a grammar can take seconds over one minified line, and no one reads colour there. */
const LONG_LINE = /[^\n]{2001}/;

/** The theme's highlight class each token kind is coloured by; a class the theme lacks reads as plain code. */
const SYNTAX_CLASS: Record<Exclude<MobileSyntaxTokenKind, 'plain'>, string> = {
  comment: 'comment',
  keyword: 'keyword',
  string: 'string',
  number: 'number',
  type: 'built_in',
  function: 'title',
  variable: 'variable',
  meta: 'meta',
  tag: 'tag',
};

/** The words VoiceOver says before the code: "TypeScript code block, 12 lines" in the screen's strings. */
export function spokenCodeBlock(strings: RenderStrings, code: string, language?: string | null): string {
  const lines = code === '' ? 0 : code.split('\n').length;
  const lang = language?.trim();
  return lang ? say(strings.codeBlockLanguage, { lang, n: lines }) : say(strings.codeBlock, { n: lines });
}

export function Code(props: {
  code: string;
  language?: string | null;
  theme: RenderTheme;
  strings: RenderStrings;
  actions?: Pick<RenderActions, 'copy'>;
  /** The header's text when it is not the language (a file name). */
  label?: string;
  /** Colour the code (the default); false while its fence is still arriving. */
  highlight?: boolean;
  /** The system selects the code (the default); a reply with its own select menu turns it off. */
  selectable?: boolean;
  /** A long press on the block (the reply's menu for it). */
  onLongPress?: () => void;
}) {
  const { code, language, theme, strings, actions, label, highlight = true, selectable = true, onLongPress } = props;
  // each piece keyed by where it starts in the code, which names it for as long as the code only grows
  const segments = useMemo(() => {
    let at = 0;
    const grammar = !highlight || LONG_LINE.test(code) ? 'plaintext' : language?.trim().toLowerCase() || 'plaintext';
    return highlightMobileCode(code, grammar).segments.map((segment) => {
      const piece = { ...segment, at };
      at += segment.text.length;
      return piece;
    });
  }, [code, language, highlight]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const title = label ?? language?.trim();
  const copy = actions?.copy;
  const header = (title || copy) && (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 6 }}>
      <Text numberOfLines={1} style={{ flex: 1, color: theme.inkMuted, fontFamily: theme.fonts.sans, fontSize: theme.sizes.small }}>
        {title}
      </Text>
      {copy && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={copied ? strings.copied : strings.copy}
          hitSlop={8}
          onPress={() => {
            copy(code);
            setCopied(true);
          }}
          style={{ paddingVertical: 4, paddingLeft: 12 }}
        >
          <Text style={{ color: theme.link, fontFamily: theme.fonts.sans, fontSize: theme.sizes.small }}>
            {copied ? strings.copied : strings.copy}
          </Text>
        </Tap>
      )}
    </View>
  );
  return (
    <View style={{ backgroundColor: theme.codeBg, borderRadius: 10, borderWidth: 1, borderColor: theme.line, overflow: 'hidden' }}>
      {header && onLongPress ? (
        <Tap feel="none" accessible={false} delayLongPress={350} onLongPress={onLongPress}>
          {header}
        </Tap>
      ) : (
        header
      )}
      <Sideways fill onLongPress={onLongPress}>
        {/* one stop: the spoken form, then the code itself (the coloured pieces inside would be read one by one) */}
        <View accessible accessibilityLabel={`${spokenCodeBlock(strings, code, language)}. ${code}`} style={{ padding: 12 }}>
          <Text selectable={selectable} style={{ color: theme.codeInk, fontFamily: theme.fonts.mono, fontSize: theme.sizes.code }}>
            {segments.map((segment) => (
              <Text
                key={segment.at}
                style={{ color: segment.kind === 'plain' ? theme.codeInk : (theme.syntax[SYNTAX_CLASS[segment.kind]] ?? theme.codeInk) }}
              >
                {segment.text}
              </Text>
            ))}
          </Text>
        </View>
      </Sideways>
    </View>
  );
}
