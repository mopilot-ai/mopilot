// window.native.fs's types (local file helpers), merged into NativeApi; the calls are declared in electron/bridge/fs.cjs.
export type DatabasePage = {
  tables: string[];
  table: string | null;
  columns: string[];
  rows: (string | null)[][];
  offset: number;
  /** null when counting took too long */
  total: number | null;
  more: boolean;
  error?: { message: string; retry: boolean };
};

declare module '../native' {
  interface NativeApi {
    fs: {
      exists(p: string): Promise<boolean>;
      /** The file or folder a path in a reply names ("~" is home, a relative path is in `cwd`), or null when nothing is there. */
      messagePath(text: string, cwd: string | null): Promise<{ path: string; kind: 'file' | 'dir'; opens: boolean } | null>;
      /** Make <root>/<date>/<slug> for a projectless chat. */
      mkdirProjectless(root: string, date: string, slug: string): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
      readText(p: string): Promise<string | null>;
      /** A bounded PDF/Office/EPUB read; legacy DOC/PPT return text, RTF/ODT return HTML. */
      readPreview(
        p: string,
      ): Promise<{ kind: 'binary'; data: Uint8Array } | { kind: 'text'; text: string } | { kind: 'html'; html: string }>;
      /** One page of 100 rows of one table of a SQLite file, and the names of its tables. */
      readDatabase(p: string, request: { table: string | null; offset: number }): Promise<DatabasePage>;
      /** Write a text file (atomically, through symlinks), with or without a harness running. */
      writeText(p: string, text: string): Promise<{ ok: boolean; error?: string }>;
      /** $CODEX_HOME and the Claude CLI's config folder, as main sees them. */
      configRoots(): Promise<{ home: string; codexHome: string; claudeRoot: string }>;
      /** A folder's entries (empty when unreadable): the file tree and the automations list, with no harness running. */
      readDir(p: string): Promise<{ fileName: string; isDirectory: boolean }[]>;
      remove(p: string): Promise<{ ok: boolean; error?: string }>;
      readImageDataUrl(p: string): Promise<string | null>;
      /** Added to a codex-asset: address so a canvas may read the picture it serves. */
      pixelsToken(): Promise<string>;
      saveTempImage(dataUrl: string): Promise<string | null>;
      /** A stashed prompt's files: the temp folder's copied into the entry's own folder (src/lib/promptStash.ts); the attachments back, each at its new path. */
      stashKeep(id: string, attachments: import('../../store/types').Attachment[]): Promise<import('../../store/types').Attachment[]>;
      /** The entry's files copied back to the temp folder for a restored prompt. */
      stashRelease(id: string, attachments: import('../../store/types').Attachment[]): Promise<import('../../store/types').Attachment[]>;
      /** The entry is gone: its files go. */
      stashDrop(id: string): Promise<void>;
      /** Files of entries not in `ids` go. */
      stashSweep(ids: string[]): Promise<void>;
      /** Keep a large paste as a private .txt in the app's data folder; null when it is too big or cannot be written. */
      savePastedText(text: string): Promise<string | null>;
      pathForFile(f: File): string;
    };
  }
}
