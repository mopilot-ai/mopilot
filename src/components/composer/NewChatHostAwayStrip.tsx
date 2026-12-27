// The offline strip above the new chat's composer: the machine its Run on chip picked, when that machine does not answer, in the same words and with the same action (Check again, Start Host) a started chat's strip has, so a chat sent to a machine whose Host is down says so instead of only "Starting chat".
import { useEffect } from 'react';
import type { ChatMachine } from '../../lib/chatMachine';
import { useHostAnswered } from '../../lib/host';
import { useHostMachines } from '../../lib/hostMachines';
import { useStore } from '../../store/core';
import { newChatHostPick } from '../../store/projects';
import { dropNewChatHost } from '../../store/repositoryDraft';
import { cannotStart } from '../../lib/defaultMachine';
import { MachineAwayStrip } from './HostAwayStrip';

export function NewChatHostAwayStrip() {
  const pick = useStore((s) => newChatHostPick(s));
  const { machines, resolved } = useHostMachines();
  const row = pick ? machines.find((m) => m.id === pick.id) : undefined;
  const chosen = useStore((s) => s.prefs.newChatMachine);
  const answered = useHostAnswered();
  // the machine Settings starts new chats on is judged once a draft, on the first real reading: this computer instead when
  // it can't take a chat then. Away later (asleep, a dropped link) the draft stays and the strip says so; a pick the person made is not judged.
  const judge = !!pick?.remembered && !pick.settled && chosen?.id === pick.id && answered && resolved;
  const fallBack = judge && cannotStart(row);
  useEffect(() => {
    if (fallBack) dropNewChatHost(pick!);
    else if (judge) useStore.setState({ newChatHost: { ...pick!, settled: true } });
  }, [judge, fallBack, pick]);
  // a pick the registry no longer lists says nothing: the chip offers another machine
  const machine: ChatMachine | null = pick && row ? { id: pick.id, name: row.name, away: row.status === 'offline', row } : null;
  return <MachineAwayStrip machine={machine} />;
}
