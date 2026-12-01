// The harness picker's terminal agents, for a new chat: each preset whose program is installed, and the user's own
// commands. Picking one starts a terminal chat in the draft's folder at once (it takes no first message).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useEffect } from 'react';
import { MenuRow } from '../ui/MenuList';
import { SquareTerminal } from '../ui/icons';
import { refreshTerminalAgents, useTerminalChats, type TerminalAgentOffer } from '../../session/harness/terminal';
import { startTerminalChat } from '../../store/send';
import { useStore } from '../../store/core';
import { HARNESS_LABEL } from '../../harness/types';

/** What a terminal agent's row says under its name. */
export function terminalRowLine(a: Pick<TerminalAgentOffer, 'preset' | 'hooks' | 'command'>) {
  if (!a.preset) return a.command;
  return a.hooks ? 'In its own terminal · status from its hooks' : 'In its own terminal';
}

/**
 * What a terminal agent's row is called: the harness's own name when MoPilot runs it as a chat too ("opencode", as its
 * harness row says), and "Codex in Terminal" for the two that also have a chat row above, so the two rows differ.
 */
export function terminalRowLabel(a: Pick<TerminalAgentOffer, 'id' | 'label' | 'preset'>, basics: readonly { id: string; label: string }[]) {
  if (!a.preset) return a.label;
  // the first-tier harnesses (HARNESS_LABEL's keys) have a chat row of their own above
  if (Object.hasOwn(HARNESS_LABEL, a.id)) return `${HARNESS_LABEL[a.id as keyof typeof HARNESS_LABEL]} in Terminal`;
  return basics.find((h) => h.id === a.id)?.label ?? a.label;
}

/** `onPicked`: the menu closes; the chat then starts in the draft's folder (it says itself why one didn't). */
export function TerminalRows({ onPicked }: { onPicked: () => void }) {
  // asked each time the menu opens: an agent installed since shows up
  useEffect(() => void refreshTerminalAgents(), []);
  const agents = useTerminalChats((s) => s.agents);
  const basics = useStore((s) => s.basicHarnesses);
  const list = (agents ?? []).filter((a) => a.found);
  if (!list.length) return null;
  return (
    <>
      <div className="menu-sep" role="separator" />
      <div className="perm-menu-head" role="presentation">
        In a terminal
      </div>
      {list.map((a) => (
        // not a harness row (.hp-row): Claude Code in its terminal is another choice than Claude Code as a chat
        <MenuRow
          key={a.id}
          className="has-desc terminal-row"
          aria-label={`${a.label} in a terminal`}
          data-terminal-agent={a.id}
          onClick={() => {
            onPicked();
            void startTerminalChat(a.id, a.label);
          }}
        >
          <span className="menu-icon hp-icon">
            <SquareTerminal size={18} />
          </span>
          <span className="menu-label">
            <span className="menu-title hp-title">{terminalRowLabel(a, basics)}</span>
            <span className="menu-desc">{terminalRowLine(a)}</span>
          </span>
          <span className="menu-check" />
        </MenuRow>
      ))}
    </>
  );
}
