// What a chat that ran out of quota says (src/store/chats.ts): offer switching harness only when another harness is
// ready to pick from, else point to Settings without promising a specific fallback harness.
export function limitNoteText(from: string, canSwitch: boolean): string {
  return canSwitch
    ? `${from} limit reached. Switch harness to continue in this chat.`
    : `${from} limit reached. Set up another harness in Settings to continue in this chat, or try again when the limit resets.`;
}
