// The one-click fix for a machine whose Host is not where the app installed it (#5840): Reinstall Host over the machine's ssh, through the same install Add uses (the machine keeps its record, name and chats), or, with no ssh from here, Add by command for the one line to run there.
import { useState } from 'react';
import { toast } from '../../store/core';
import { native } from '../../lib/native';
import { openAddByCommand } from '../../lib/addMachine';
import type { HostMachineRow } from '../../lib/hostMachines';
import { userError } from '../../../shared/userError.mjs';

export function ReinstallButton({ machine, label, by }: { machine: HostMachineRow; label: string; by: 'ssh' | 'command' }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    // no ssh from here (machineStatus gives 'command' to a row with none, or no address): the Add sheet's Any network gives the one command to run on the machine
    if (by === 'command') return openAddByCommand();
    setBusy(true);
    try {
      const r = (await native.host.add(machine.address!)) as { ok?: boolean; paired?: boolean; error?: string } | null;
      if (!r?.ok) toast(r?.error || `MoPilot couldn’t reinstall the Host on ${machine.name}.`, 'error');
      else if (!r.paired) toast(`The Host is back on ${machine.name}. Pair it with the code it printed.`, 'info');
    } catch (e) {
      toast(userError(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="btn-pill soft small" disabled={busy} onClick={() => void run()} aria-label={`${label} on ${machine.name}`}>
      {busy ? 'Reinstalling…' : label}
    </button>
  );
}
