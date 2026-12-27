// Types for accountMeta.mjs: a saved login's own name and whether automatic switching skips it.
export const MAX_ACCOUNT_NAME: number;
export interface AccountMetaEntry {
  name?: string;
  paused?: true;
}
export function metaKey(harness: string, account: string): string;
export function cleanAccountName(value: unknown): string | null;
export function patchedMeta(
  entry: AccountMetaEntry | null | undefined,
  patch: { name?: unknown; paused?: unknown },
): AccountMetaEntry | null;
