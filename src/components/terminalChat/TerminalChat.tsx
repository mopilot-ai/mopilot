// A terminal chat's view (docs/terminal-chats.md): its agent's own terminal, which main owns, with what MoPilot knows
// of it above: running or exited, and working, waiting or done when the agent's hooks say so. Nothing starts by itself:
// a chat restored after a restart shows its saved scrollback and offers Start again (or Resume session).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useMemo } from 'react';
import { useStore } from '../../store/core';
import { TermView } from '../panels/TerminalPanel';
import { SquareTerminal } from '../ui/icons';
import { startTerminalAgent, terminalKeyOf, terminalTransport, useTerminalChats, type TerminalView } from '../../session/harness/terminal';
import { terminalLabelOf } from '../../harness/terminalLabels';

/** The status line above the terminal: what MoPilot knows, and nothing it doesn't (no hooks: no working or done). */
export function terminalStatusText(v: Pick<TerminalView, 'process' | 'exitCode' | 'status' | 'hooks'> | undefined): string {
  if (!v || v.process === 'idle') return 'Not running';
  if (v.process === 'exited') return v.exitCode ? `Exited with code ${v.exitCode}` : 'Exited';
  if (v.status === 'working') return 'Working';
  if (v.status === 'waiting') return 'Waiting for you';
  if (v.status === 'done') return 'Done';
  return 'Running';
}

/**
 * What a chat whose agent isn't running offers: Start (again), and Resume session too once its hooks named the agent's
 * own session (Claude Code and Codex reopen one); none while it runs.
 */
export function startChoices(v: Pick<TerminalView, 'process' | 'session' | 'hooks'> | undefined) {
  if (!v || v.process === 'running') return [];
  const start = { label: v.process === 'idle' ? 'Start' : 'Start again', resume: false };
  return v.session && v.hooks ? [{ label: 'Resume session', resume: true }, start] : [start];
}

/** `readOnly`: a view that can't act on the chat (an earlier MoMo chat, a read-only pane): no typing, no Start. */
export function TerminalChat({ threadId, readOnly = false }: { threadId: string; readOnly?: boolean }) {
  const key = useStore((s) => terminalKeyOf(threadId, s));
  const view = useTerminalChats((s) => s.views[key]);
  const label = view?.label ?? terminalLabelOf(key) ?? 'Terminal';
  // one view per terminal: its kept output, then what follows; a new key (the chat moved on) is a new view. The tab is
  // only its id here: main's terminal knows its own folder and title
  const tab = useMemo(() => ({ id: `terminal-chat:${key}`, cwd: '', title: '' }), [key]);
  const transport = useMemo(() => terminalTransport(key), [key]);
  const choices = readOnly ? [] : startChoices(view);
  return (
    <div className="thread-view terminal-chat" data-thread-id={threadId} data-terminal-chat={key}>
      <div className="terminal-chat-bar">
        <SquareTerminal size={14} />
        <span className="terminal-chat-label">{label}</span>
        <span className={`terminal-chat-status ${view?.status ?? view?.process ?? 'idle'}`} role="status">
          {terminalStatusText(view)}
        </span>
        <span className="terminal-chat-spacer" />
        {choices.map((c, i) => (
          <button
            key={c.label}
            className={`btn sm${i === 0 ? ' primary' : ''}`}
            onClick={() => void startTerminalAgent(key, { resume: c.resume })}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="terminal-chat-body">
        <TermView tab={tab} visible transport={transport} onExit={() => undefined} readOnly={readOnly || view?.process !== 'running'} />
      </div>
    </div>
  );
}
