// The view of one agent's sign-in on a machine, as main pushes it (electron/host/signin.cjs): its state, the page it opened, the code to type, and where the way back lands.
export type HostSigninView = {
  hostId: string;
  harness: string;
  state: 'starting' | 'waiting' | 'signed-in' | 'failed' | 'cancelled' | 'expired' | 'unreachable';
  codes: string[];
  link: boolean;
  /** the vendor page this sign-in opened on this Mac, to open again from the row; null until one was */
  url: string | null;
  error: string | null;
  /** Why a failure has a specific recovery action. */
  reason?: 'no_page' | 'host_update' | null;
  /** One main-owned Git sign-in and the interrupted operations explicitly joined to it. */
  attemptId?: string;
  recoveryKeys?: string[];
  /** the agent finishes this sign-in on the machine's own loopback: the person hands back the address their browser ended on (`signinAddress`) */
  callback?: boolean;
};
