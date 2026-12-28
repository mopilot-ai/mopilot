// Settings › Connections › Machines: the machines Host can run chats on, one row each (MachineRow), an Add machine button that opens the one Add machine sheet (AddMachineDialog), and the Sign-in section (how machines sign in, Sign out everywhere).
import { useEffect, useRef, useState } from 'react';
import { useHostAccess } from '../../../lib/host';
import { readHostMachinesAgain, useHostMachines } from '../../../lib/hostMachines';
import { useHostSignins } from '../../../lib/hostSignin';
import { useGitSignIn } from '../../../lib/hostGitSignIn';
import { installAndWait, useHostInstalls } from '../../../lib/hostInstall';
import { PendingChatDeletions } from './PendingChatDeletions';
import { visiblePoll } from '../../../lib/visiblePoll';
import { MachineRow } from './MachineRow';
import { useAppVersion } from '../../../lib/useAppVersion';
import { openAddMachine } from '../../../lib/addMachine';
import { useFlag } from '../../../lib/flags';
import { useEffectOn } from '../../../lib/effects';
import { useStore } from '../../../store/core';
import { focusMachineRow, windowFocusEnv } from '../../../lib/settingsFocus';
import { AddByCodeDialog } from './AddByCodeDialog';
import { HostSigninMethod } from './HostSigninMethod';
import { HostRotateKey } from './HostRotateKey';
import { useHostChatIndex } from '../../../lib/hostChatIndex';
import { get as getState } from '../../../store/core';
import { visibleChats } from '../../../store/split';
import type { InstallAgent } from './MachineAgentActions';

/** The clock "seen 2 h ago" is told from, moved each minute while the window shows. */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => visiblePoll('host-machines-clock', 60_000, () => setNow(Date.now())), []);
  return now;
}

/** `onInstall`: installs a missing Claude Code or Codex on a machine; by default the machine's Host installs it itself (the one-click install, src/lib/hostInstall.ts). */
export function HostMachines({ onInstall = installAndWait }: { onInstall?: InstallAgent }) {
  const allowed = useHostAccess();
  const installs = useHostInstalls();
  const { machines, registryUnreadable } = useHostMachines();
  // another part of the window may still be following the list: opening the page on a failed read asks again
  useEffectOn([], () => {
    if (registryUnreadable) readHostMachinesAgain();
  });
  const signins = useHostSignins();
  const gitSignIns = useGitSignIn(machines);
  const now = useMinuteClock();
  // each machine's chats as this Mac lists them: a running one makes its row busy, a Host that cannot list them needs its update
  const { indexes } = useHostChatIndex(() => visibleChats(getState()));
  const appVersion = useAppVersion();
  const codePair = useFlag('host.codePair');
  const [byCode, setByCode] = useState(false);
  // a link that names a machine (the sidebar's Manage connection) lands on its row, once the row is there; the same link followed again lands again
  const route = useStore((s) => s.route);
  const list = useRef<HTMLDivElement>(null);
  const linked = route.name === 'settings' && machines.some((m) => m.id === route.machine) ? route : null;
  useEffect(() => {
    if (!linked?.machine || !list.current) return;
    return focusMachineRow(list.current, linked.machine, windowFocusEnv);
  }, [linked]);
  if (!allowed) return null;
  return (
    <section className="settings-group machines-page" aria-label="Machines">
      <div className="machines-head">
        <div>
          <h2 className="settings-group-title">Machines</h2>
          <div className="settings-group-desc">Run chats on your other computers.</div>
        </div>
        {/* with pairing by code on, Add opens the code dialog first (it offers SSH too); off, it is the SSH sheet as before */}
        <button className="btn-pill primary" onClick={codePair ? () => setByCode(true) : openAddMachine}>
          Add machine
        </button>
      </div>
      {registryUnreadable && (
        <div className="config-warning" role="alert">
          Couldn't read the saved machines.{' '}
          <button className="btn-pill soft" onClick={readHostMachinesAgain}>
            Retry
          </button>
        </div>
      )}
      <div ref={list} className="machine-list" aria-label="My machines">
        {machines.length === 0
          ? !registryUnreadable && <div className="machine-empty">No machines yet.</div>
          : machines.map((m) => (
              <MachineRow
                key={m.id}
                machine={m}
                signins={signins}
                installs={installs}
                onInstall={onInstall}
                now={now}
                gitSignIn={gitSignIns.get(m.id)}
                chats={indexes.get(m.id)}
                appVersion={appVersion}
              />
            ))}
      </div>
      {byCode && <AddByCodeDialog onClose={() => setByCode(false)} />}
      <PendingChatDeletions />
      <HostSigninMethod />
      <HostRotateKey machines={machines} />
    </section>
  );
}
