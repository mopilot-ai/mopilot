// window.native.secrets' types, merged into NativeApi; the calls are declared in electron/bridge/secrets.cjs.

export interface SavedSecretRef {
  id: string;
  name: string;
  path: string;
}

export interface SavedSecretRow {
  id: string;
  name: string;
  chatId: string | null;
  usedAt: number;
}

declare module '../native' {
  interface NativeApi {
    secrets: {
      save(chatId: string | null, list: ({ name: string; value: string } | { name: string; from: string })[]): Promise<SavedSecretRef[]>;
      /** The request_secret card: a value to save, {} to hand over the saved one, null to decline. */
      answer(approvalId: string, reply: { value?: string } | null): Promise<boolean>;
      list(): Promise<SavedSecretRow[]>;
      remove(id: string): Promise<boolean>;
    };
  }
}
