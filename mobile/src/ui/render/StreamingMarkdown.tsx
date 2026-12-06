// A reply's Markdown as it streams (plan R7): the text paced in even steps and each new word fading in like Claude's, still under Reduce Motion.
import type { ComponentProps } from 'react';
import { useReducedMotionEnabled } from '../ds';
import { Markdown } from './Markdown';
import { useReveal } from './useReveal';

type MarkdownProps = ComponentProps<typeof Markdown>;

/**
 * `Markdown` of the part of `text` that shows now (`useReveal`), with the word fade on while the reply streams and while its
 * last steps drain. Under Reduce Motion the text shows as it arrives, with no pacing and no fade. A row that mounts with a
 * finished reply draws it whole.
 */
export function StreamingMarkdown({
  id,
  text,
  streaming,
  flush,
  ...rest
}: Omit<MarkdownProps, 'source' | 'streaming' | 'fade'> & {
  /** names the reply for as long as it is mounted */
  id: string;
  text: string;
  /** the reply is still arriving */
  streaming: boolean;
  /** true when the app is back in front after being away: what arrived meanwhile shows now, unpaced */
  flush?: () => boolean;
}) {
  const reduced = useReducedMotionEnabled();
  const source = useReveal({ id, text, streaming, reduced, flush });
  // a reply that stopped streaming still has steps to show: it reads as streaming until they have
  const live = streaming || source.length < text.length;
  return <Markdown {...rest} source={source} streaming={live} fade={live && !reduced} />;
}
