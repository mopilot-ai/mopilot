// The composer add menu's terminal agents, for a new chat: each preset whose program is installed, and the user's own
// commands. Picking one starts a terminal chat in the draft's folder at once (it takes no first message).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useEffect } from 'react';
import { refreshTerminalAgents, useTerminalChats, type TerminalAgentOffer } from '../../session/harness/terminal';
import { startTerminalChat } from '../../store/send';
import { useStore } from '../../store/core';

/** What a terminal agent's row is called: just the agent's name, as the harness list spells it ("opencode"). */
export function terminalRowLabel(a: Pick<TerminalAgentOffer, 'id' | 'label' | 'preset'>, basics: readonly { id: string; label: string }[]) {
  if (!a.preset) return a.label;
  return basics.find((h) => h.id === a.id)?.label ?? a.label;
}

/** A terminal agent a new chat can start in: its id, its row's name, and starting it. */
export interface TerminalOffer {
  id: string;
  title: string;
  start: () => void;
}

/**
 * The terminal agents a new chat can start, asked again each time `open` turns on (an agent installed since shows up);
 * none while `enabled` is off (an existing chat, or MoMo's), which then asks nothing. Starting one makes the chat in
 * the draft's folder, which says itself why it didn't.
 */
export function useTerminalOffers(open: boolean, enabled: boolean): TerminalOffer[] {
  useEffect(() => {
    if (open && enabled) void refreshTerminalAgents();
  }, [open, enabled]);
  const agents = useTerminalChats((s) => s.agents);
  const basics = useStore((s) => s.basicHarnesses);
  if (!enabled) return [];
  return (agents ?? [])
    .filter((a) => a.found)
    .map((a) => ({ id: a.id, title: terminalRowLabel(a, basics), start: () => void startTerminalChat(a.id, a.label) }));
}
