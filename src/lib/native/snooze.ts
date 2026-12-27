// window.native.snooze's types, merged into NativeApi; the calls are declared in electron/bridge/snooze.cjs.
declare module '../native' {
  interface NativeApi {
    snooze: {
      set(chatId: string, until: number): Promise<{ ok: true; until: number } | { ok: false; reason: 'time' | 'gone' | 'waiting' }>;
      /** Bring a chat back, whether it is snoozed or back and not opened yet. */
      clear(chatId: string): Promise<boolean>;
      /** A chat that came back was opened: its back mark goes. */
      opened(chatId: string): Promise<boolean>;
    };
  }
}
export {};
