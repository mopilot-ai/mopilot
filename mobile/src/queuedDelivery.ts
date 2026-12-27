// Sends a waiting message, and its files again, to its own computer, whichever one is on screen, for as long as the sign-in lasts.
import { keptFiles, queuedRequest } from './keptFiles';
import { MAX_QUEUED, sendCall, sendExtras, type createOutbox, type QueuedSend } from './outbox';
import { IMAGE_UPDATE } from './remote/messageIdentity';
import { requestError } from './remote/requestError';

export function queuedDelivery(o: {
  /** Counts the sign-ins. */
  generation: () => number;
  request: (method: string, params: Record<string, unknown>, pair: string) => Promise<unknown>;
  supportsImages: (pair: string) => boolean;
  sendIds: ReadonlyMap<string, boolean>;
  readyToSend: () => Promise<boolean>;
}) {
  return async (item: QueuedSend) => {
    if (item.images && !o.supportsImages(item.pairId)) throw new Error(IMAGE_UPDATE);
    const generation = o.generation();
    const request = queuedRequest(
      () => o.generation() === generation,
      (method, params) => o.request(method, params, item.pairId),
    );
    const go = (ready: QueuedSend) => request(...sendCall(ready, o.sendIds.get(ready.pairId) === true, Date.now() + 30000));
    const files = keptFiles();
    if (files && item.attachments.length && !(await o.readyToSend()))
      throw requestError({ code: 'failed', message: 'Could not save this send on the phone. Try again.' });
    return files ? files.deliver(item, request, go) : go(item);
  };
}

export function dropQueuedPair(outbox: Pick<ReturnType<typeof createOutbox>, 'drop'>, pair: string) {
  keptFiles()?.forgetUploads(pair);
  outbox.drop(pair);
}

export async function keepQueuedFiles(
  pair: string,
  id: string,
  attachments: string[],
  current: () => boolean,
  markKept: () => boolean,
  retire: () => void,
) {
  if (attachments.length && (await keptFiles()?.keep(pair, id, attachments, current)) && !markKept()) retire();
}

/** Check the targeted computer's capabilities and queue a send without changing its owner. */
export function queuePhoneSend(o: {
  pair: () => string | null;
  snapshot: () => { phase: string; outbox: QueuedSend[] };
  outbox: ReturnType<typeof createOutbox>;
  supportsImages: (pair: string) => boolean;
  lastSendIds: ReadonlyMap<string, boolean>;
  persist: (items: QueuedSend[]) => void;
}) {
  return (chatId: string, text: string, attachments: string[] = [], skills: string[] = [], momo?: true, pictures: string[] = []) => {
    const pairId = o.pair();
    if (!pairId) throw new Error('Connect to a computer first');
    if (pictures.length && !o.supportsImages(pairId)) throw new Error(IMAGE_UPDATE);
    const state = o.snapshot();
    if (state.outbox.length >= MAX_QUEUED)
      throw new Error('Too many messages are waiting. Cancel some, or wait until your computer has taken them.');
    if (o.lastSendIds.get(pairId) === false && state.phase !== 'online')
      throw new Error('This computer is running an older MoPilot that cannot hold messages for later. Update it; your draft is kept.');
    const id = o.outbox.add({ pairId, chatId, text, attachments, ...sendExtras(skills, momo) }, pictures);
    void keepQueuedFiles(
      pairId,
      id,
      attachments,
      () => o.snapshot().outbox.some((item) => item.id === id),
      () => o.outbox.markKept(id),
      () => o.persist(o.snapshot().outbox),
    );
    return id;
  };
}
