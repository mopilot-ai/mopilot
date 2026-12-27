/** A handoff block without the mark of its pictures. */
export function withoutImagesMark<T>(text: T): T;
/** How many earlier pictures a user message's handoff block says went with it. */
export function handoffImageCount(content: unknown): number;
/** A user message's content without the earlier pictures the switch sent again (the last pictures in it). */
export function withoutHandoffImages<T>(content: T): T;
/** The attachments of a message's options for the model alone: the earlier pictures a handoff sends again. */
export function handoffImageAttachments(
  opts: { handoffImages?: unknown } | null | undefined,
): { kind: 'image'; path: string; name: string }[];
