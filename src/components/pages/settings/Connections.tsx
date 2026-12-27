// Settings → Connections → Control other devices: the saved SSH hosts that are not machines yet, and a terminal to one.

import { Group, Row } from './Controls';
import { isWin } from '../../../lib/platform';
import { Ellipsis, SquareTerminal } from '../../ui/icons';
import { useRef, useState } from 'react';
import { useStore, setPrefs, toast } from '../../../store/core';
import { navigate, openPaneTab } from '../../../store/panes';
import { Menu, MenuItem, useAnchor } from '../../ui/Popover';

import { useHostMachines } from '../../../lib/hostMachines';
import { addHeld, openAddMachine, openLinkedAdd } from '../../../lib/addMachine';
import { cancelOnEscape, isEnter } from '../../../lib/focus';
import { addressWith, NO_SSH_OPTIONS, saveSshOptions, sshMachineId, withSaved, type SshOptions } from './sshOptions';
import { sshTarget } from '../../../../shared/host/sshDestination.mjs';
import { connectionColorOf } from '../../../../shared/connectionColors.mjs';
import { SshOptionsFields } from './SshOptionsFields';
import { ConsequenceConfirm } from './ConsequenceConfirm';
import { ConnectionColorMenu } from '../../sidebar/ConnectionColorMenu';

export { sshMachineId };

/** Open `ssh` to a target in a terminal tab, with its port and the identity file chosen for it. */
export function openSshTerminal(target: string) {
  const { home, prefs } = useStore.getState();
  const to = sshTarget(target);
  const identity = prefs.sshIdentities?.[target];
  const args = [...to.args, ...(identity ? ['-i', identity] : []), '--', to.target];
  openPaneTab('terminal', {
    title: target,
    cwd: home ?? '/',
    command: [isWin ? 'ssh.exe' : '/usr/bin/ssh', ...args],
  });
  navigate({ name: 'home' });
}

/** One saved address: its one button, and the rest under "…". `setup`: where Host is, the address can be made a machine. */
function SavedTarget({ target, setup, onRemove }: { target: string; setup: boolean; onRemove: () => void }) {
  const color = useStore((s) => connectionColorOf(s.prefs, sshMachineId(target)));
  const menu = useAnchor<HTMLButtonElement>();
  const [asking, setAsking] = useState(false);
  // the "…" that was pressed
  const dots = useRef<HTMLButtonElement | null>(null);
  // an add already at work is shown, never written over
  const setUp = () => (addHeld() ? openAddMachine() : openLinkedAdd({ destination: target, folder: '', activate: true }));
  return (
    <>
      <Row
        title={
          <>
            {color && <span className={`conn-color-dot conn-color-${color} ssh-host-dot`} aria-hidden="true" />}
            {target}
          </>
        }
        desc={setup ? 'Not set up yet' : undefined}
      >
        <button type="button" className="btn-pill soft" onClick={setup ? setUp : () => openSshTerminal(target)}>
          {setup ? 'Set up' : 'Open terminal'}
        </button>
        <button
          ref={menu.ref}
          type="button"
          className="icon-btn"
          onClick={(e) => {
            dots.current = e.currentTarget;
            menu.toggle();
          }}
          aria-label={`More for ${target}`}
        >
          <Ellipsis size={16} />
        </button>
      </Row>
      <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-end" width={200}>
        {setup && <MenuItem onSelect={() => openSshTerminal(target)}>Open terminal</MenuItem>}
        <ConnectionColorMenu machineId={sshMachineId(target)} />
        <MenuItem
          danger
          onSelect={() => {
            // the question gives the keyboard back to where it was: the row's "…", not this item, which is gone
            dots.current!.focus();
            setAsking(true);
          }}
        >
          Remove
        </MenuItem>
      </Menu>
      {asking && (
        <ConsequenceConfirm
          title={`Remove ${target}?`}
          lines={['This forgets the address, and the identity file and color chosen for it.']}
          action="Remove"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            onRemove();
          }}
        />
      )}
    </>
  );
}

/**
 * Saved SSH hosts. `machines`: under the machines list, only those that are not one, each to be set up, and no group where there are none.
 * Without it Host does not exist here: the group stands alone, opens terminals and adds addresses.
 */
export function SshHosts({ machines: underMachines = false }: { machines?: boolean }) {
  const prefs = useStore((s) => s.prefs);
  const [adding, setAdding] = useState(false);
  const [host, setHost] = useState('');
  const [options, setOptions] = useState<SshOptions>(NO_SSH_OPTIONS);
  const hosts = prefs.sshHosts ?? [];
  // the button that opened the fields takes the keyboard back when they close
  const left = useRef(false);
  const opener = (el: HTMLButtonElement | null) => {
    if (!el || !left.current) return;
    left.current = false;
    el.focus();
  };
  // a target that is also a Host machine is listed once, among the machines
  const { machines, resolved } = useHostMachines();
  const asMachine = new Set(machines.map((m) => m.id));
  const plain = hosts.filter((h) => !asMachine.has(sshMachineId(h)));
  // until main has listed the machines, one of them would flash here as an address
  if (underMachines && (!resolved || !plain.length)) return null;
  const leave = () => {
    left.current = true;
    setHost('');
    setOptions(NO_SSH_OPTIONS);
    setAdding(false);
  };
  const add = () => {
    const typed = host.trim();
    if (!/^[\w.@:-]+$/.test(typed) || typed.startsWith('-')) return toast('Enter a host like user@example.com', 'error');
    const h = addressWith(typed, options.port);
    if (h === null) return toast('Enter a port from 1 to 65535, in one place', 'error');
    setPrefs({ sshHosts: [...new Set([...hosts, h])] });
    saveSshOptions(h, withSaved(h, options));
    leave();
  };
  const remove = (target: string) => {
    setPrefs({ sshHosts: hosts.filter((x) => x !== target) });
    saveSshOptions(target, { identity: '', color: null });
  };
  return (
    <Group title="SSH hosts">
      {plain.map((h) => (
        <SavedTarget key={h} target={h} setup={underMachines} onRemove={() => remove(h)} />
      ))}
      {!underMachines &&
        (adding ? (
          <div onKeyDown={(e) => cancelOnEscape(e, leave) && e.stopPropagation()}>
            <Row title="Host">
              <input
                className="text-input slim wide"
                autoFocus
                placeholder="user@example.com"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                onKeyDown={(e) => {
                  if (!isEnter(e)) return;
                  // taken here: saving puts the keyboard on Add, which this same key would otherwise press
                  e.preventDefault();
                  add();
                }}
              />
              <button className="btn-pill soft" onClick={leave}>
                Cancel
              </button>
              <button className="btn-pill" onClick={add}>
                Save
              </button>
            </Row>
            <div className="ssh-options-row">
              <SshOptionsFields value={options} onChange={setOptions} onEnter={add} />
            </div>
          </div>
        ) : hosts.length ? (
          <Row title="Add another host">
            <button ref={opener} className="btn-pill soft" onClick={() => setAdding(true)}>
              Add
            </button>
          </Row>
        ) : (
          <div className="connections-empty">
            <span className="conn-icons">
              <SquareTerminal size={20} strokeWidth={1.5} />
            </span>
            <div>Connect to a remote device through SSH connection</div>
            <button ref={opener} className="btn-white" onClick={() => setAdding(true)}>
              Add
            </button>
          </div>
        ))}
    </Group>
  );
}
