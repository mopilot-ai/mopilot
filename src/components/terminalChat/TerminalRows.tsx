// The composer add menu's terminal agents, for a new chat: each preset whose program is installed, and the user's own
// commands. Picking one starts a terminal chat in the draft's folder at once (it takes no first message). With a machine
// picked for the chat the agent runs there, so a preset is offered when that machine has its program.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useEffect } from 'react';
import { refreshTerminalAgents, useTerminalChats, type TerminalAgentOffer } from '../../session/harness/terminal';
import { startTerminalChat } from '../../store/send';
import { useStore } from '../../store/core';
import { newChatHostPick } from '../../store/projects';
import { useHostMachines } from '../../lib/hostMachines';
import { sshTargetOf } from '../../lib/machineShell';

/** What a terminal agent's row is called: just the agent's name, as the harness list spells it ("opencode"). */
export function terminalRowLabel(a: Pick<TerminalAgentOffer, 'id' | 'label' | 'preset'>, basics: readonly { id: string; label: string }[]) {
  if (!a.preset) return a.label;
  return basics.find((h) => h.id === a.id)?.label ?? a.label;
}

/** A machine's agents, as far as a terminal agent's row needs them: which are installed there. */
type MachineAgents = readonly { id: string; state: string | null }[];

/** A preset's program is there: on this computer by main's own look, on a machine by the agents its Host lists as installed (the user's own commands are theirs to know). */
export function terminalAgentThere(a: Pick<TerminalAgentOffer, 'id' | 'preset' | 'found'>, machine?: MachineAgents) {
  if (!machine) return a.found;
  return !a.preset || machine.some((x) => x.id === a.id && x.state !== 'missing');
}

/**
 * Where a new chat's terminal agent would run, by the machine picked for it: undefined for this computer, the machine's own agents for one added over ssh (none until its Host has answered), and null for a machine this computer has no ssh to, where no terminal chat can run (store/chatCreation.ts).
 */
export function terminalMachineAgents(
  host: { id: string } | null,
  machines: readonly { id: string; agents: MachineAgents }[],
): MachineAgents | null | undefined {
  if (!host) return undefined;
  if (!sshTargetOf(host.id)) return null;
  return machines.find((m) => m.id === host.id)?.agents ?? [];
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
 * the draft's folder, which says itself why it didn't. With a machine picked for the chat they are the ones that machine
 * can run, and none for a machine this computer has no ssh to.
 */
export function useTerminalOffers(open: boolean, enabled: boolean): TerminalOffer[] {
  useEffect(() => {
    if (open && enabled) void refreshTerminalAgents();
  }, [open, enabled]);
  const agents = useTerminalChats((s) => s.agents);
  const basics = useStore((s) => s.basicHarnesses);
  const host = useStore((s) => newChatHostPick(s));
  const { machines } = useHostMachines();
  const machine = terminalMachineAgents(host, machines);
  if (!enabled || machine === null) return [];
  return (agents ?? [])
    .filter((a) => terminalAgentThere(a, machine))
    .map((a) => ({ id: a.id, title: terminalRowLabel(a, basics), start: () => void startTerminalChat(a.id, a.label) }));
}
