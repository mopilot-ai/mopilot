// The Bots page's last view of the bots, for code that is not a component (where a chat opens): the Bots page's own hook (components/bots/useMolly.ts) keeps it current.
import type { MollyState } from '../../shared/model/molly';

let last: MollyState | null = null;

/** Remembers the view the page last loaded. */
export function rememberMolly(state: MollyState | null): void {
  last = state;
}

/** The view the page last loaded, or null before it has. */
export const mollyNow = (): MollyState | null => last;
