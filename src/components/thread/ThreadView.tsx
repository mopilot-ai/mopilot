// A chat as every pane shows it: its transcript and composer (TranscriptView), or, while its current segment is an
// agent's own terminal (docs/terminal-chats.md), that terminal.
import { lazy, memo, Suspense, type ReactNode } from 'react';
import { useStore } from '../../store/core';
import { currentFamily } from '../../harness/family';
import { TranscriptView } from './TranscriptView';
export { friendlyError } from './view/friendlyError';
export { linkify } from './view/UserMessage';

/** Loaded with the first terminal chat shown: the terminal (xterm) stays out of every transcript's load. */
const TerminalChat = lazy(() => import('../terminalChat/TerminalChat').then((m) => ({ default: m.TerminalChat })));

export type ThreadViewProps = {
  threadId: string;
  inPane?: boolean;
  readOnly?: boolean;
  composer?: boolean;
  /** a read-only view's own note (ComposerArea) */
  readOnlyNote?: ReactNode;
};

/** Memoized like the transcript it usually is: it re-renders only when its props or the chat's family change. */
export const ThreadView = memo(function ThreadView(props: ThreadViewProps) {
  const terminal = useStore((s) => currentFamily(s.segments[props.threadId], props.threadId) === 'terminal');
  if (!terminal) return <TranscriptView {...props} />;
  return (
    <Suspense fallback={<div className="thread-empty">Loading…</div>}>
      <TerminalChat threadId={props.threadId} readOnly={!!props.readOnly} />
    </Suspense>
  );
});
