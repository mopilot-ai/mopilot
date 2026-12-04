// Settings → Connections: SSH hosts.

import { Group, Row } from './Controls';
import { isWin } from '../../../lib/platform';
import { SquareTerminal, Trash2 } from '../../ui/icons';
import { useState } from 'react';
import { useStore, setPrefs, toast } from '../../../store/core';
import { navigate, openPaneTab } from '../../../store/panes';
import { Tooltip } from '../../ui/Popover';
import { useHostMachines } from '../../../lib/hostMachines';
import { isEnter } from '../../../lib/focus';
import { addressWith, NO_SSH_OPTIONS, saveSshOptions, sshMachineId, withSaved, type SshOptions } from './sshOptions';
import { sshTarget } from '../../../../shared/host/sshDestination.mjs';
import { connectionColorOf } from '../../../../shared/connectionColors.mjs';
import { SshOptionsFields } from './SshOptionsFields';
import { ColorSwatches } from './ColorSwatches';

export { sshMachineId };

/** Open `ssh` to a target in a terminal tab, with its port and the identity file chosen for it. */
export function openSshTerminal(target: string) {
  const { home, prefs } = useStore.getState();
  const to = sshTarget(target);
  const identity = prefs.sshIdentities?.[target];
  const args = [...to.args, ...(identity ? ['-i', identity] : []), '--', to.target];
  openPaneTab('terminal', { title: target, cwd: home ?? '/', command: [isWin ? 'ssh.exe' : '/usr/bin/ssh', ...args] });
  navigate({ name: 'home' });
}

/** One saved target: connect, its colour (a dot that opens the swatches) and Remove. */
function SavedTarget({ target, onRemove }: { target: string; onRemove: () => void }) {
  const prefs = useStore((s) => s.prefs);
  const [picking, setPicking] = useState(false);
  const identity = prefs.sshIdentities?.[target] ?? '';
  const color = connectionColorOf(prefs, sshMachineId(target));
  return (
    <>
      <Row title={target} desc={identity ? `SSH · ${identity}` : 'SSH'}>
        <button
          type="button"
          className={`conn-color-dot ${color ? `conn-color-${color}` : 'none'}`}
          aria-label={`Colour of ${target}`}
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
        />
        <button className="btn-pill soft" onClick={() => openSshTerminal(target)}>
          Connect
        </button>
        <Tooltip label="Remove">
          <button className="icon-btn xs" onClick={onRemove} aria-label="Remove">
            <Trash2 size={14} />
          </button>
        </Tooltip>
      </Row>
      {/* under its row, not a settings row of its own: it is part of this target's */}
      {picking && (
        <div className="ssh-options-row">
          <ColorSwatches
            value={color}
            onChange={(next) => {
              saveSshOptions(target, { identity, color: next });
              setPicking(false);
            }}
          />
        </div>
      )}
    </>
  );
}

/** Saved SSH hosts; opening one starts `ssh <host>` in a terminal tab. */
export function SshConnections() {
  const prefs = useStore((s) => s.prefs);
  const [adding, setAdding] = useState(false);
  const [host, setHost] = useState('');
  const [options, setOptions] = useState<SshOptions>(NO_SSH_OPTIONS);
  const hosts = prefs.sshHosts ?? [];
  // a target that is also a Host machine is listed once, under My machines
  const { machines } = useHostMachines();
  const asMachine = new Set(machines.map((m) => m.id));
  const plain = hosts.filter((h) => !asMachine.has(sshMachineId(h)));
  const add = () => {
    const typed = host.trim();
    if (!/^[\w.@:-]+$/.test(typed) || typed.startsWith('-')) return toast('Enter a host like user@example.com', 'error');
    const h = addressWith(typed, options.port);
    if (h === null) return toast('Enter a port from 1 to 65535, in one place', 'error');
    setPrefs({ sshHosts: [...new Set([...hosts, h])] });
    saveSshOptions(h, withSaved(h, options));
    setHost('');
    setOptions(NO_SSH_OPTIONS);
    setAdding(false);
  };
  const remove = (target: string) => {
    setPrefs({ sshHosts: hosts.filter((x) => x !== target) });
    saveSshOptions(target, { identity: '', color: null });
  };
  return (
    <Group title="SSH connections from this Mac">
      {plain.map((h) => (
        <SavedTarget key={h} target={h} onRemove={() => remove(h)} />
      ))}
      {adding ? (
        <>
          <Row title="Host">
            <input
              className="text-input slim wide"
              autoFocus
              placeholder="user@example.com"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              onKeyDown={(e) => isEnter(e) && add()}
            />
            <button className="btn-pill soft" onClick={add}>
              Save
            </button>
          </Row>
          <div className="ssh-options-row">
            <SshOptionsFields value={options} onChange={setOptions} onEnter={add} />
          </div>
        </>
      ) : (
        !hosts.length && (
          <div className="connections-empty">
            <span className="conn-icons">
              <SquareTerminal size={20} strokeWidth={1.5} />
            </span>
            <div>Connect to a remote device through SSH connection</div>
            <button className="btn-white" onClick={() => setAdding(true)}>
              Add
            </button>
          </div>
        )
      )}
      {hosts.length > 0 && !adding && (
        <Row title="Add another host">
          <button className="btn-pill soft" onClick={() => setAdding(true)}>
            Add
          </button>
        </Row>
      )}
    </Group>
  );
}
