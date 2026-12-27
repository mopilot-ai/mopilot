// Whether New chat is open for this account, and whether the home's "Start a new chat" asked for it (not a computer just paired): only then is its waiting page shown while the computer connects.
import { useState } from 'react';

/** `creatingFor`: the account that opened New chat. Returns whether it is open for `userId`, whether the pill asked for it, and the way the pill records its ask. */
export function useAskedNewChat(creatingFor: string | undefined, userId: string | undefined) {
  const [askedFor, setAskedFor] = useState<string | undefined>();
  const creating = creatingFor !== undefined && creatingFor === userId;
  // closing New chat forgets the tap, so a later landing is not mistaken for one
  if (askedFor !== undefined && !creating) setAskedFor(undefined);
  return { creating, asked: creating && askedFor === userId, ask: setAskedFor };
}
