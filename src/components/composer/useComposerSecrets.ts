// Sending a draft's secrets: main keeps each value and writes its file, and the message gets only name and path.
import { useRef } from 'react';
import { secretName, secretNote } from '../../../shared/secretShape.mjs';
import { native } from '../../lib/native';
import { errorText } from '../../lib/ignored';
import { chipsOf, setChips, useChipsOf } from '../../store/secretChips';
import { toast } from '../../store/core';

export function useComposerSecrets(draftKey: string, threadId: string | null) {
  const count = useChipsOf(draftKey).length;
  const busy = useRef(false);
  /**
   * Saves the draft's chips. Null when they couldn't be saved (nothing is sent); else what the message becomes, and how
   * to put the chips back when it doesn't go out.
   */
  const seal = async (send: boolean, machine: boolean) => {
    const chips = chipsOf(draftKey);
    // a goal or a cloud task takes no secret: its chips stay in the box
    if (!send || !chips.length) return { text: (v: string) => v, restore: () => undefined };
    // a chip made before the draft was pointed at another machine: its file can't go there
    if (machine) {
      toast('Another machine can\u2019t take a secret. Remove it or keep it as text.', 'error');
      return null;
    }
    if (busy.current) return null;
    if (chips.some((c) => !secretName(c.name))) {
      toast('Give each secret a name', 'error');
      return null;
    }
    busy.current = true;
    const saved = await native.secrets
      .save(
        threadId,
        chips.map(({ name, value, from }) => (from ? { name, from } : { name, value })),
      )
      .catch((error: unknown) => {
        toast(`Couldn't save the secret: ${errorText(error)}`, 'error');
        return null;
      });
    busy.current = false;
    if (!saved) return null;
    setChips(draftKey, []);
    const note = secretNote(saved);
    return { text: (v: string) => (v.trim() ? `${v}\n\n${note}` : note), restore: () => setChips(draftKey, chips) };
  };
  return { count, seal };
}
