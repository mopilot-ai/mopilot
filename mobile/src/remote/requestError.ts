// A request to the computer that failed: the code its answer carried, kept beside its words, and what the failure means for the person. No imports: the feed and the runtime read it too.
export function requestError(error?: { code?: string; message?: string }) {
  return Object.assign(new Error(error?.message || 'Request failed'), error?.code ? { code: error.code } : {});
}

const OFFLINE = 'Your computer is offline or asleep. Wake it, check MoPilot is signed in there, and try again.';
/** A request the connection lost. */
export const UNREACHED = "Couldn't reach your computer. Try again.";
/** A request that a computer, which was there, left without an answer. */
export const UNANSWERED = "Your computer didn't answer. Try again.";

/** What a rejected request means for the user: an offline Mac says so, a request without an answer says that, and a lost one (or a bare code such as INVALID_STATE_ERR) says it did not reach the computer, instead of the runtime's transport errors. */
export function explain(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  if (/^(Computer is offline|Relay disconnected)/i.test(text)) return OFFLINE;
  if (/^(Request timed out|The Host did not answer)/i.test(text)) return UNANSWERED;
  return /^(relay acknowledgement timed out|Connection closed|Connect to a computer first|The Host is not connected|The Host connection changed)/i.test(
    text,
  ) || /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(text)
    ? UNREACHED
    : text;
}
/**
 * Whether nobody answered in the whole time a request has: the phone's own limit, a Mac's limit for reading a chat (electron/app/chromePanelHistory.cjs)
 * or a machine's. The computer was there, so nothing else on the screen explains the wait, and it was no blip.
 */
export const unanswered = (error: unknown) => /^(Your computer didn't answer|Reading this chat took too long)/i.test(explain(error));
/**
 * Whether the computer has no memory to read the chat (electron/platform/claudeTurnsWorker.cjs, #6649). Each try costs it gigabytes and ends the
 * same, so only the person asks again.
 */
export const tooLarge = (error: unknown) => /^This chat is too large/i.test(explain(error));
/** Whether the connection ended the request, or it never left: that says nothing of the computer or of what was asked. */
export const cutOffOnTheWay = (error: unknown) => [UNREACHED, OFFLINE].includes(explain(error));
