// window.native.attention's types, merged into NativeApi; the calls are declared in electron/bridge/attention.cjs.
import type { AttentionItem } from '../../../shared/attention.mjs';

declare module '../native' {
  interface NativeApi {
    attention: {
      list(): Promise<AttentionItem[]>;
      /** one finished or failed entry, or all of them with none named */
      dismiss(chatId?: string | null): Promise<void>;
      onChanged(cb: (items: AttentionItem[]) => void): () => void;
    };
  }
}
