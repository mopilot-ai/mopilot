// A mermaid diagram: asks for the engine when it mounts, shows the source in a code block until a drawing exists and whenever there is none, and never runs what the source says.
import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Code } from './Code';
import type { EngineLoader, MermaidEngine, RenderStrings, RenderTheme } from './contract';
import { loadMermaidEngine, useEngine } from './engines';

type Props = {
  source: string;
  theme: RenderTheme;
  strings: RenderStrings;
  /** Where the engine comes from; the app's own loader by default. */
  load?: EngineLoader<MermaidEngine>;
  /** Turns what the engine drew (an SVG string) into something to show; without it the source stays. The string is never put into the page as markup here. */
  present?: (drawn: string) => ReactNode;
  /** A long press on the source while it stands in for the drawing (the reply's menu). */
  onLongPress?: () => void;
};

type Outcome = { draw: MermaidEngine; key: string; svg: string | null };

export function Mermaid({ source, theme, strings, load = loadMermaidEngine, present, onLongPress }: Props) {
  const engine = useEngine(load);
  const draw = engine.state === 'ready' ? engine.engine : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // a new source, a new theme or a new engine is a new drawing: the old one is never shown for it
  const key = `${theme.dark ? 'dark' : 'light'}:${source}`;
  useEffect(() => {
    if (!draw) return;
    let live = true;
    // an engine that throws before it returns a promise is a rejection like any other
    new Promise<string>((resolve) => resolve(draw(source, theme.dark))).then(
      (svg) => live && setOutcome({ draw, key, svg }),
      () => live && setOutcome({ draw, key, svg: null }),
    );
    return () => {
      live = false;
    };
  }, [draw, key, source, theme.dark]);
  const mine = outcome?.draw === draw && outcome.key === key ? outcome : null;
  // the failure line says the engine itself gave up; a missing engine is not a failure
  const failed = engine.state === 'failed' || mine?.svg === null;
  const drawing = mine?.svg != null && present ? present(mine.svg) : null;
  return (
    <View accessible accessibilityLabel={`${strings.diagram}. ${source}${failed ? `. ${strings.diagramFailed}` : ''}`}>
      {drawing ?? <Code code={source} language="mermaid" theme={theme} strings={strings} onLongPress={onLongPress} />}
      {failed && (
        <Text style={{ fontFamily: theme.fonts.sans, fontSize: theme.sizes.small, color: theme.inkMuted, paddingTop: 4 }}>
          {strings.diagramFailed}
        </Text>
      )}
    </View>
  );
}
