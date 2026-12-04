// The options of an ssh connection beside its address (Add a machine and Settings › Connections › SSH): a port, which becomes part of the saved address; an identity file and a colour, kept in prefs by that address.
import { normalAddress, withPort } from '../../../../shared/host/sshDestination.mjs';
import { withConnectionColor, connectionColorOf, type ConnectionColor } from '../../../../shared/connectionColors.mjs';
import { setPrefs, useStore } from '../../../store/core';

/** What the fields hold: `identity` '' for none (`forgetIdentity`: emptied by hand, so a saved one is dropped), `color` null for none. */
export type SshOptions = { port: string; identity: string; color: ConnectionColor | null; forgetIdentity?: boolean };
export const NO_SSH_OPTIONS: SshOptions = Object.freeze({ port: '', identity: '', color: null });

/** The Host machine id a saved ssh target becomes (electron/host/machines.cjs). */
export const sshMachineId = (target: string) => `ssh:${target}`;

/** The address with the port field's port, in the one form targets are saved and machines are named under; null when the two do not go together. */
export function addressWith(address: string, port: string): string | null {
  const joined = withPort(address, port);
  return joined === null ? null : normalAddress(joined);
}

/** Keeps a target's identity file and colour; an empty field forgets what was kept. */
export function saveSshOptions(target: string, { identity, color }: Pick<SshOptions, 'identity' | 'color'>) {
  const { prefs } = useStore.getState();
  const { [target]: _old, ...others } = prefs.sshIdentities ?? {};
  const file = identity.trim();
  const before = savedSshOptions(target);
  if (before.identity === file && before.color === color) return;
  setPrefs({
    sshIdentities: file ? { ...others, [target]: file } : others,
    connectionColors: withConnectionColor(prefs.connectionColors, sshMachineId(target), color),
  });
}

/** What is kept for a target. */
export const savedSshOptions = (target: string): Pick<SshOptions, 'identity' | 'color'> => {
  const { prefs } = useStore.getState();
  return { identity: prefs.sshIdentities?.[target] ?? '', color: connectionColorOf(prefs, sshMachineId(target)) };
};

/** `options` for a target that may be saved already: a field never filled keeps what was saved. */
export function withSaved(target: string, options: SshOptions): SshOptions {
  const saved = savedSshOptions(target);
  const identity = options.identity.trim() || (options.forgetIdentity ? '' : saved.identity);
  return { ...options, identity, color: options.color ?? saved.color };
}
