// window.native.notifySound's types, merged into NativeApi; the calls are declared in electron/bridge/notifySound.cjs.
declare module '../native' {
  interface NativeApi {
    notifySound: {
      /** The Mac's own sounds, by name; none elsewhere. */
      system(): Promise<string[]>;
      play(choice: import('../../../shared/notifySound.d.mts').SoundChoice | 'default'): Promise<void>;
      /** Asks for a file and, when one is chosen, saves it as this kind's sound. */
      pick(kind: import('../../../shared/notifySound.d.mts').SoundKind): Promise<boolean>;
    };
  }
}
export {};
