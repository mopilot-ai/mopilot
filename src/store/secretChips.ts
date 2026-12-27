// Secrets waiting in composers, by draft: held in memory only, so no draft on disk ever has a value.
import { create } from 'zustand';
import { native } from '../lib/native';
import { errorText } from '../lib/ignored';
import { toast } from './core';

export interface SecretChip {
  id: number;
  name: string;
  value: string;
  /** a secret saved before, handed to this chat by the person: the window holds its id, never its value */
  from?: string;
}

interface SecretChips {
  chips: Record<string, SecretChip[]>;
  /** the draft whose "Add a secret" dialog is open */
  adding: string | null;
}

export const useSecretChips = create<SecretChips>(() => ({ chips: {}, adding: null }));

let serial = 0;
const NONE: SecretChip[] = [];
export const chipsOf = (key: string) => useSecretChips.getState().chips[key] ?? NONE;
export const useChipsOf = (key: string) => useSecretChips((s) => s.chips[key] ?? NONE);

export const setChips = (key: string, chips: SecretChip[]) => useSecretChips.setState((s) => ({ chips: { ...s.chips, [key]: chips } }));

/** A second secret of one name gets a number, so both can be told apart. */
export function addChip(key: string, name: string, value: string, from?: string) {
  const taken = new Set(chipsOf(key).map((c) => c.name.toLowerCase()));
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name}_${n}`;
  setChips(key, [...chipsOf(key), { id: ++serial, name: free, value, ...(from ? { from } : {}) }]);
}

/**
 * A message that comes back into the chat's box gives its secrets back as chips of the saved ones, so that its agent is told of them
 * again when it is sent.
 */
export async function giveSecretsBack(chatId: string, names: string[]) {
  try {
    const saved = await native.secrets.list();
    let gone = false;
    for (const name of names) {
      const row = saved.find((s) => s.chatId === chatId && s.name === name);
      if (!row) gone = true;
      else if (!chipsOf(chatId).some((c) => c.from === row.id)) addChip(chatId, name, '', row.id);
    }
    if (gone) toast('A secret of this message was deleted. Add it again.', 'error');
  } catch (error) {
    toast(`Couldn't add the message's secrets: ${errorText(error)}`, 'error');
  }
}

export const openAddSecret = (key: string | null) => useSecretChips.setState({ adding: key });
