// What a Host's refusal means for a message: the path was lost and it goes again, or it was not taken and the person may send it again.

/**
 * What a Host refuses before it did anything (`NOT_DONE` in host/src/ledger.mjs): the message was not taken, and the same one may be sent again
 * once the cause is gone. tests/phoneHostRefused.test.ts holds the two lists together.
 */
export const HOST_NOT_DONE: ReadonlySet<string> = new Set(
  `harness_not_configured host_too_old credential_unavailable login_unavailable login_signed_out login_limited login_removed not_supported
  org_identity_busy spend_limit policy_refused mode_unavailable image_unavailable image_fault outside_roots not_a_directory invalid_path
  session_journal_unreadable epoch_store_unreadable owner_store_unreadable agent_missing agent_signed_out directory_missing unsupported
  unknown_client stale_epoch session_storage_unavailable session_journal_full session_journal_budget session_journal_busy side_chat_starting
  side_chat_fork_timeout session_journal_delete_failed`.split(/\s+/),
);

/**
 * It did not reach the machine, or the answer did not come back, and it may be sent again under its key. The outbox reads an error that carries a
 * code as the machine's own answer, so a lost path is told as the connection closing, which it waits out.
 */
export const pathLost = (error: unknown): unknown =>
  ['unreachable', 'timeout'].includes(String((error as { code?: string } | null)?.code)) ? new Error('Connection closed') : error;

/** For what was refused before the message left the phone, or may be asked any number of times: whatever the machine's reason, it was not sent. */
export function notSent(error: unknown): Error {
  const told = pathLost(error);
  if (told !== error) return told as Error;
  const code = String((error as { code?: string } | null)?.code);
  return Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
    code: HOST_NOT_DONE.has(code) ? code : 'failed',
  });
}
