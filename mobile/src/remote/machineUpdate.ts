// "Update computer" on a machine's page: what the section says for how the Mac tells the update stands, and the press, which asks the Mac (machines.update) and shows its refusal in its own words.
import { useRef, useState } from 'react';
import { errorText } from '../../../shared/userError.mjs';
import type { MobileRuntime } from '../contracts';
import { useSelectedRequest } from './useOwnedRequest';
import type { Machine, MachineUpdate } from './machines';

export type UpdateWords = {
  outOfDate: string;
  update: string;
  updating: (percent: number | undefined) => string;
  waits: string;
  failed: string;
  tryAgain: string;
};
export const UPDATE_WORDS: UpdateWords = {
  outOfDate: 'Host is out of date',
  update: 'Update computer',
  updating: (percent) => (percent === undefined ? 'Updating…' : `Updating… ${percent}%`),
  waits: 'Updates when idle',
  failed: 'Update failed',
  tryAgain: 'Try again',
};

export type UpdateSection = { line: string; detail: string | null; action: string | null };

/** The section for an update's state; `asking` a press the Mac has not answered, `refused` what it answered with. */
export function updateSection(update: MachineUpdate, words: UpdateWords, asking = false, refused: string | null = null): UpdateSection {
  if (asking || update.state === 'running') return { line: words.updating(update.percent), detail: null, action: null };
  if (update.state === 'waiting') return { line: words.waits, detail: null, action: null };
  if (refused || update.state === 'failed') return { line: words.failed, detail: refused ?? update.error ?? null, action: words.tryAgain };
  return { line: words.outOfDate, detail: null, action: words.update };
}

/** The section a machine's page draws, with its press; null when the Mac offers none or the phone cannot ask it. */
export function useMachineUpdate(runtime: MobileRuntime | undefined, machine: Machine, words: UpdateWords = UPDATE_WORDS) {
  // what a press of this page came to: it speaks only of the machine and the offer it was made on, so a later answer of the Mac replaces it
  const [state, setState] = useState<{ on: string; asking: boolean; refused: string | null }>({ on: '', asking: false, refused: null });
  const busy = useRef(new Set<string>());
  // each change of the offer starts afresh, so a refusal never comes back with an offer that does
  const offer = useRef<{ runtime?: MobileRuntime; words: string; n: number }>({ words: '', n: 0 });
  const owner = runtime?.snapshot();
  const request = useSelectedRequest(runtime);
  const lock = JSON.stringify([owner?.selectedPair, owner?.generation, machine.id]);
  const said = JSON.stringify([lock, machine.update?.state, machine.update?.error]);
  if (offer.current.words !== said || offer.current.runtime !== runtime) offer.current = { runtime, words: said, n: offer.current.n + 1 };
  if (!runtime || !request || !owner?.selectedPair || owner.phase !== 'online' || !machine.update) return null;
  const id = machine.id;
  const epoch = offer.current.n;
  const on = String(epoch);
  const current = () => {
    const now = runtime.snapshot();
    return (
      offer.current.n === epoch && now.phase === 'online' && now.selectedPair === owner.selectedPair && now.generation === owner.generation
    );
  };
  const mine = state.on === on ? state : { on, asking: false, refused: null };
  const section = updateSection(machine.update, words, mine.asking, mine.refused);
  const press = () => {
    if (!current() || !section.action || busy.current.has(lock)) return;
    busy.current.add(lock);
    setState({ on, asking: true, refused: null });
    request('machines.update', { id })
      .then(
        () => current() && setState({ on, asking: false, refused: null }),
        (error: unknown) => current() && setState({ on, asking: false, refused: errorText(error) }),
      )
      .finally(() => busy.current.delete(lock));
  };
  return { ...section, press };
}
