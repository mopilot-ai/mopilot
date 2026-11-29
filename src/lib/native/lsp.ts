// window.native.lsp's types (the Files pane editor's language servers), merged into NativeApi; the calls are declared in electron/bridge/lsp.cjs.
export {};

/** A server that a file's language has, but that isn't installed (or would not start): what the user may install. */
export type LspServerInfo = { id: string; name: string; install: string };

/** What opening a server for a folder and language gave (electron/platform/lsp/manager.cjs). */
export type LspOpen =
  | { ok: true; id: string; server: string; languageId: string }
  | { ok: false; reason: 'unsupported' }
  | { ok: false; reason: 'missing'; server: LspServerInfo }
  | { ok: false; reason: 'failed'; server: LspServerInfo; message: string };

declare module '../native' {
  interface NativeApi {
    lsp: {
      /** `load`: this page load's own id, so a reload's servers start over */
      open(load: string, root: string, lang: string): Promise<LspOpen>;
      send(id: string, json: string): void;
      close(id: string): Promise<boolean>;
      onMessage(cb: (id: string, json: string) => void): () => void;
      onEnded(cb: (id: string, message: string) => void): () => void;
    };
  }
}
