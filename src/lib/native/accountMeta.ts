// window.native.accountMeta's types, merged into NativeApi; the calls are declared in electron/bridge/accountMeta.cjs.
import type { AccountMetaEntry } from '../../../shared/accountMeta.mjs';
import type { History } from '../../../shared/usageHistory.mjs';

/** Every saved login's entry, by the key shared/accountMeta.mjs metaKey makes. */
export type AccountMetaList = Record<string, AccountMetaEntry>;

declare module '../native' {
  interface NativeApi {
    accountMeta: {
      list(): Promise<AccountMetaList>;
      /** Names a login (`name`: empty clears it) or pauses it from automatic switching; returns every entry, or rejects when it could not be saved. */
      set(harness: 'claude' | 'codex', account: string, patch: { name?: string | null; paused?: boolean }): Promise<AccountMetaList>;
      /** Told with every entry when any window, or a removed login, changes one. */
      onChanged(cb: (list: AccountMetaList) => void): () => void;
      /** The usage history main keeps: readings by login and window, oldest first (shared/usageHistory.mjs). */
      history(): Promise<History>;
      onHistoryChanged(cb: (history: History) => void): () => void;
    };
  }
}
