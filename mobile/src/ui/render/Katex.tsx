// A formula: asks for the engine when it mounts, shows the TeX source until a typeset result exists and whenever there is none, and never runs what the source says.
import { useMemo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Code } from './Code';
import type { EngineLoader, KatexEngine, RenderStrings, RenderTheme } from './contract';
import { loadKatexEngine, useEngine } from './engines';

type Props = {
  tex: string;
  /** A formula on its own line (a code block while it is only source) rather than inside a sentence (a line of text). */
  display: boolean;
  theme: RenderTheme;
  strings: RenderStrings;
  /** Where the engine comes from; the app's own loader by default. */
  load?: EngineLoader<KatexEngine>;
  /** Turns what the engine typeset (HTML or SVG as a string) into something to show; without it the source stays. The string is never put into the page as markup here. */
  present?: (typeset: string) => ReactNode;
  /** A long press on the source while it stands in for the drawing (the reply's menu). */
  onLongPress?: () => void;
};

export function Katex({ tex, display, theme, strings, load = loadKatexEngine, present, onLongPress }: Props) {
  const engine = useEngine(load);
  const typeset = useMemo(() => {
    if (engine.state !== 'ready') return null;
    try {
      // null is a formula the engine cannot parse: it keeps its source, as does one that throws
      return engine.engine(tex, display);
    } catch {
      return null;
    }
  }, [engine, tex, display]);
  const drawing = typeset !== null && present ? present(typeset) : null;
  const label = `${strings.formula}. ${tex}`;
  if (!display)
    return (
      <Text
        accessible
        accessibilityLabel={label}
        style={{ fontFamily: theme.fonts.mono, fontSize: theme.sizes.code, color: theme.codeInk }}
      >
        {drawing ?? tex}
      </Text>
    );
  return (
    <View accessible accessibilityLabel={label}>
      {drawing ?? <Code code={tex} language="latex" theme={theme} strings={strings} onLongPress={onLongPress} />}
    </View>
  );
}
