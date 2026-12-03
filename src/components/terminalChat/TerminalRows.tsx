// The harness picker's terminal agents, for a new chat: each preset whose program is installed, and the user's own
// commands. Picking one starts a terminal chat in the draft's folder at once (it takes no first message). With a machine
// picked for the chat the agent runs there, so a preset is offered when that machine has its program.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useEffect } from 'react';
import { MenuRow } from '../ui/MenuList';
import { SquareTerminal } from '../ui/icons';
import { refreshTerminalAgents, useTerminalChats, type TerminalAgentOffer } from '../../session/harness/terminal';
import { startTerminalChat } from '../../store/send';
import { useStore } from '../../store/core';

/** What a terminal agent's row is called: just the agent's name, as the harness list spells it ("opencode"), under the "In a terminal" header. */
export function terminalRowLabel(a: Pick<TerminalAgentOffer, 'id' | 'label' | 'preset'>, basics: readonly { id: string; label: string }[]) {
  if (!a.preset) return a.label;
  return basics.find((h) => h.id === a.id)?.label ?? a.label;
}

/** A preset's program is there: on this computer by main's own look, on a machine by the agents its Host lists as installed (the user's own commands are theirs to know). */
export function terminalAgentThere(
  a: Pick<TerminalAgentOffer, 'id' | 'preset' | 'found'>,
  machine?: readonly { id: string; state: string | null }[],
) {
  if (!machine) return a.found;
  return !a.preset || machine.some((x) => x.id === a.id && x.state !== 'missing');
}

/**
 * `onPicked`: the menu closes; the chat then starts in the draft's folder (it says itself why one didn't).
 * `machine`: the agents of the machine picked for the chat, where the agent will run.
 */
export function TerminalRows({ onPicked, machine }: { onPicked: () => void; machine?: readonly { id: string; state: string | null }[] }) {
  // asked each time the menu opens: an agent installed since shows up
  useEffect(() => void refreshTerminalAgents(), []);
  const agents = useTerminalChats((s) => s.agents);
  const basics = useStore((s) => s.basicHarnesses);
  const list = (agents ?? []).filter((a) => terminalAgentThere(a, machine));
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
          className="terminal-row"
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
          </span>
          <span className="menu-check" />
        </MenuRow>
      ))}
    </>
  );
}
