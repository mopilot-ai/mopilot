// Holds a shared item's attachment uploads across a reconnect and acknowledges only the item this composer sent.
import { useEffect, useState } from 'react';
import type { MobileRuntime } from '../contracts';
import { startChat, type Owned, type StartInput } from '../remote/client';
import { useAttachments } from '../remote/useAttachments';
import { lostInFlight } from '../remote/unconfirmed';
import { handoffSent, heldHandoff, shareFiles } from './handoff';
import { startShared } from './startReceipt';

export function useShareHandoff(runtime: MobileRuntime, request: Owned) {
  const [held] = useState(() => heldHandoff(runtime.snapshot().user?.id));
  const [scope] = useState(() => (held ? shareFiles(held, request.pair) : null));
  const files = useAttachments(request, scope?.key);
  const add = files.add;
  useEffect(() => {
    if (!held || !scope || scope.seeded) return;
    scope.seeded = true;
    for (const file of held.files) add(file);
  }, [held, scope, add]);
  const start = (input: StartInput) =>
    startShared(
      held,
      input.startId,
      () => startChat(request, input),
      (error) => {
        const now = runtime.snapshot();
        return lostInFlight(error) || now.selectedPair !== request.pair || now.generation !== request.generation;
      },
    );
  return { files, start, acknowledgeShare: () => handoffSent(held?.owner === runtime.snapshot().user?.id ? held : null) };
}
