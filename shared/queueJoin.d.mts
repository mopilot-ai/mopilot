import type { QueuedMessage } from './model/session';
import type { Attachment } from './model/store';

/** Whether queued row `q` is the user's own plain message that "Send all" may join. */
export function joinable(q: QueuedMessage): boolean;
/** The rows that join the first joinable one, in queue order; `extra` is the caller's own further test. */
export function joinRun<Q extends QueuedMessage>(queue: Q[], extra?: (q: Q) => boolean): Q[];
/** The rows' text as one, and where each row's text starts in it. */
export function joinText(run: QueuedMessage[]): { text: string; starts: number[] };
/** The rows' attachments in order, a skill chip's offset moved to its row's place in the joined text. */
export function joinAttachments(run: QueuedMessage[], starts: number[]): Attachment[];
