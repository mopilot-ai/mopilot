// The harness switch every composer surface shows as the chat's destination: the one waiting for the next message, else the one main is settling.
import type { PendingSwitch } from '../../shared/model/harness';
import type { SessionState } from '../../shared/model/session';

/**
 * Main clears `pendingSwitch` as the message leaves and marks `switching` until the target's session is open
 * (electron/session/controllerSwitch.cjs). Reading only `pendingSwitch` drew the harness being left for that gap (seconds
 * on a slow agent): every surface that names the destination reads it through here instead.
 */
export const switchTargetOf = (s: Pick<SessionState, 'pendingSwitch'> & { switching?: PendingSwitch | null }): PendingSwitch | null =>
  s.pendingSwitch ?? s.switching ?? null;
