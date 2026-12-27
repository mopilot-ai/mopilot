// The sidebar's machine filter: which machines' chats the person hid (pref hiddenMachines). This Mac has a name of its own because its machine id is empty.

/** The entry for this Mac in the hidden list. */
export const THIS_MAC = 'this-mac';

/** The hidden-list entry for where a chat runs: '' is this Mac, a machine's id is its own. */
export const machineEntry = (machineId: string) => machineId || THIS_MAC;

/** Whether a chat running on `owner` is hidden: null (not known yet where it runs) is never hidden, so a chat does not flicker away while main answers. */
export function machineHidden(hidden: readonly string[], owner: string | null | undefined): boolean {
  return owner !== null && owner !== undefined && hidden.includes(machineEntry(owner));
}

/** The hidden list after turning one machine's chats on or off; the entry is gone once shown. */
export function toggledMachine(hidden: readonly string[], machineId: string): string[] {
  const entry = machineEntry(machineId);
  return hidden.includes(entry) ? hidden.filter((h) => h !== entry) : [...hidden, entry];
}

/** The hidden list without the entries of machines that are gone. */
export const withoutMachines = (hidden: readonly string[], gone: readonly string[]) => hidden.filter((h) => !gone.includes(h));
