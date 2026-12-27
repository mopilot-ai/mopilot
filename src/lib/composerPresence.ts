// Which chats have a composer on screen (null: the new-chat composer), so an offer to add to a message is only made where one can.
const open = new Map<string | null, number>();

export function composerOpened(threadId: string | null) {
  open.set(threadId, (open.get(threadId) ?? 0) + 1);
  return () => {
    const left = open.get(threadId)! - 1;
    if (left) open.set(threadId, left);
    else open.delete(threadId);
  };
}

export const takesInput = (threadId: string | null) => open.has(threadId);
