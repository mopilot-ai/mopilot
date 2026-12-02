/** ACP stop reasons → the turn status the thread shows. */
/** Whether a failed prompt's error text says the harness hit its usage limit. */
export declare function isLimitError(text: unknown): boolean;
/** Whether a limit error says the account is out until a reset or a top-up, not only that it went too fast. */
export declare function isHardLimitError(text: unknown): boolean;
/** The harness's own quota notice line that ends a reply, or null when it ends with none. */
export declare function quotaNoticeLine(text: unknown): string | null;
/** Whether a reply ends with a harness's own quota notice line. */
export declare const isQuotaNotice: (text: unknown) => boolean;
/** When a limit's words say it resets (ms), counted from `at`; null when they name none, or one implausibly far. */
export declare function limitResetAt(text: string | null | undefined, at: number): number | null;
/** Whether an ACP turn's end is its harness's usage limit, and the reset its words name (ms). */
export declare function acpLimit(
  end: { stopReason?: string | null; error?: unknown; onMachine?: boolean; limit?: { resetsAt?: number | null } },
  lastText: string | null | undefined,
  at: number,
): { resetsAt: number | null } | null;
/** A turn's error as text: a Host's `{ message }` and an older record's both read as the message. */
export declare function stopErrorText(error: unknown): string | null;
/** An ACP prompt's end as the chat shows it: its status, its error, and a note for a cut-off reply or a usage limit. */
/** What to do about a provider that keeps failing, said after its error wherever the chat shows one. */
export declare const PROVIDER_NEXT_STEP: string;
/** A harness retrying its failing provider in silence, as the willRetry `error` notification the retry banner shows. */
export declare function providerRetryError(
  threadId: string,
  turnId: string,
  label: string,
  error: string,
): { threadId: string; turnId: string; willRetry: true; error: { message: string } };
export declare function acpStop(
  stopReason: string | null | undefined,
  error: string | null | undefined,
  providerError?: string | null,
): {
  status: 'completed' | 'interrupted' | 'failed';
  error: string | null;
  note: { kind: 'cutOff' | 'limit' | 'provider' | 'refusal'; text: string } | null;
};
