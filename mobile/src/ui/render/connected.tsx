// The renderers as a screen mounts them: theme and words come from the design system and the catalog, everything else is the renderer's own props.
import type { ComponentProps } from 'react';
import { Code } from './Code';
import { Diff } from './Diff';
import { Markdown } from './Markdown';
import { StreamingMarkdown } from './StreamingMarkdown';
import { useRenderStrings, useRenderTheme } from './useRender';

type Supplied = 'theme' | 'strings';
/** The props of the connected renderers: the renderer's own, without the theme and the words the connection supplies. */
export type ThemedMarkdownProps = Omit<ComponentProps<typeof Markdown>, Supplied>;
export type ThemedCodeProps = Omit<ComponentProps<typeof Code>, Supplied>;
export type ThemedDiffProps = Omit<ComponentProps<typeof Diff>, Supplied>;

/** A reply's Markdown in the app's theme and language. */
export function ThemedMarkdown(props: ThemedMarkdownProps) {
  return <Markdown {...props} theme={useRenderTheme()} strings={useRenderStrings()} />;
}

/** A reply's Markdown as it streams, paced and fading in, in the app's theme and language. */
export function ThemedStreamingMarkdown(props: Omit<ComponentProps<typeof StreamingMarkdown>, 'theme' | 'strings'>) {
  return <StreamingMarkdown {...props} theme={useRenderTheme()} strings={useRenderStrings()} />;
}

/** A code block in the app's theme and language. */
export function ThemedCode(props: ThemedCodeProps) {
  return <Code {...props} theme={useRenderTheme()} strings={useRenderStrings()} />;
}

/** A unified diff in the app's theme and language. */
export function ThemedDiff(props: ThemedDiffProps) {
  return <Diff {...props} theme={useRenderTheme()} strings={useRenderStrings()} />;
}
