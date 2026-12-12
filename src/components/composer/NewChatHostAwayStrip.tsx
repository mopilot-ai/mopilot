// The offline strip above the new chat's composer: the machine its Run on chip picked, when that machine does not answer, in the same words and with the same action (Check again, Start Host) a started chat's strip has, so a chat sent to a machine whose Host is down says so instead of only "Starting chat".
import type { ChatMachine } from '../../lib/chatMachine';
import { useHostMachines } from '../../lib/hostMachines';
import { useStore } from '../../store/core';
import { newChatHostPick } from '../../store/projects';
import { MachineAwayStrip } from './HostAwayStrip';

export function NewChatHostAwayStrip() {
  const pick = useStore((s) => newChatHostPick(s));
  const { machines } = useHostMachines();
  const row = pick ? machines.find((m) => m.id === pick.id) : undefined;
  // a pick the registry no longer lists says nothing: the chip offers another machine
  const machine: ChatMachine | null = pick && row ? { id: pick.id, name: row.name, away: row.status === 'offline', row } : null;
  return <MachineAwayStrip machine={machine} />;
}
