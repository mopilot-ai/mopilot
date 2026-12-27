// window.native.clipboard's types (the clipboard), merged into NativeApi; the calls are declared in electron/bridge/clipboard.cjs.
export {};

declare module '../native' {
  interface NativeApi {
    clipboard: {
      write(t: string): Promise<void>;
      /** Puts the file or folder at this full path itself on the clipboard, to paste as a file; false when nothing is there. */
      writeFile(path: string): Promise<boolean>;
      /** The clipboard's text. */
      readText(): Promise<string>;
      /** Paste the clipboard into the focused field without its formatting (the field's own paste). */
      pasteMatchStyle(): Promise<void>;
    };
  }
}
