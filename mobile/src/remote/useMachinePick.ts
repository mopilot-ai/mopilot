// Where a new chat runs: this Mac, or one of its Hosts from machines.list; on a Host the agents are that machine's (with why one can't run) and the chat needs a folder there.
import { useEffect, useRef, useState } from 'react';
import { useMacLink, useMachines, useMachinesState } from '../macLink';
import type { Harness } from './client';
import { lastFolder, rememberFolder } from './lastFolders';
import { agentLine, checkingRows, type Machine } from './machines';

/** A Host's agents as New chat lists them: the ready ones to pick, the rest with the Mac's reason. */
export const hostAgents = (machine: Machine): Harness[] =>
  machine.agents.map((a) => ({
    id: a.id,
    label: a.label,
    detail: agentLine(a, machine.name),
    state: a.state,
    ...(a.checking && { checking: true }),
    ...(a.state === 'ready' ? {} : { unavailable: true }),
  }));

/**
 * The machine picked (this Mac until another is), the folder on it, and the agents a new chat may use there. `machines`
 * is null on a Mac without Hosts, which keeps New chat exactly as it is for this Mac alone. A Host that leaves the list
 * puts the pick back on this Mac. A list that is only missing (the Mac is away, just back, or slow) does not: a chat must
 * never start on another machine than the one picked, and the Mac says at Start when it cannot use that one.
 */
export function useMachinePick(local: Harness[]) {
  const { pending, answered } = useMachinesState();
  const listed = useMachines();
  const { pairId, name } = useMacLink();
  // before the Mac answers, the phone's own paths alone would list each Host as offline with no agents: none inside the short wait, then "Checking…" rows that cannot be picked yet
  const machines = answered ? listed : !pending && listed ? checkingRows(listed, name) : null;
  const [host, setHost] = useState('local');
  const [folder, setFolder] = useState<string | null>(null);
  const row = machines?.find((m) => m.id === host);
  const found = row && !row.checking ? row : null;
  const last = useRef<Machine | null>(null);
  if (found) last.current = found;
  // without the Mac's word the machine picked is still the one last seen
  const machine = found ?? (host !== 'local' && !answered && last.current?.id === host ? last.current : null);
  const remote = host !== 'local' && machine !== null;
  useEffect(() => {
    if (host !== 'local' && !machine) {
      setHost('local');
      setFolder(null);
    }
  }, [host, machine]);
  return {
    machines,
    machine,
    host,
    /** Another machine: the folder a chat last used there, else none (a folder is picked there anew). */
    pick: (id: string) => {
      if (id === host) return;
      setHost(id);
      setFolder(id === 'local' ? null : lastFolder(pairId, id));
    },
    /** A chat started in this folder on the picked machine: it is offered first next time. */
    remember: (used: string) => rememberFolder(pairId, host, used),
    folder,
    setFolder,
    remote,
    harnesses: remote ? hostAgents(machine) : local,
  };
}
