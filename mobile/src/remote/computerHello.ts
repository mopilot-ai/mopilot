// Every hello observes the name and the native-correlation capability of the computer that was asked, on screen or not; the reply to a sign-in that is over is ignored.
import { learnComputerName, nameSaved } from '../computerName';
import type { createMessageIdentity } from './messageIdentity';
export function createComputerHello(
  identities: ReturnType<typeof createMessageIdentity>,
  owner: () => {
    /** Counts the sign-ins. */
    generation: number;
    vault: { updatePair: (pairId: string, change: (pair: { name?: string }) => unknown) => Promise<boolean> };
    updatePairs: (generation: number) => Promise<void>;
  },
) {
  return (answer: Promise<unknown>, pairId: string) => {
    const captured = owner();
    const current = () => captured.generation === owner().generation;
    identities.observe(pairId, answer, current);
    void learnComputerName({
      hello: () => answer,
      save: (name) => captured.vault.updatePair(pairId, (pair) => nameSaved(pair, name)),
      current,
      saved: () => captured.updatePairs(captured.generation),
    }).catch(() => undefined);
  };
}
