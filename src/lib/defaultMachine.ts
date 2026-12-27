// Where new chats start: the machines Settings offers, and when the chosen one can't take a chat.
import type { HostMachineRow } from './hostMachines';
import { needsSignin, shownAgents } from './machineAgents';

/** A machine that is gone, away or signed out of every agent takes no new chat. */
export function cannotStart(machine: HostMachineRow | undefined): boolean {
  if (!machine || machine.status === 'offline') return true;
  // signed out: every agent it has asks for a sign-in
  const agents = shownAgents(machine.agents).filter((a) => a.state !== 'missing');
  return agents.length > 0 && agents.every(needsSignin);
}
