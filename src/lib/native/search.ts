// window.native.search's types (file and text search), merged into NativeApi; the calls are declared in electron/bridge/search.cjs.
import type { FileMatch } from '../native';

declare module '../native' {
  interface NativeApi {
    /** File search over the bundled ripgrep (electron/platform/search.cjs); needs no harness. */
    search: {
      files(cwd: string, query: string, opts?: { limit?: number; dirs?: boolean }): Promise<{ files: FileMatch[] }>;
      /** The lines under `cwd` holding `query` (electron/platform/searchText.cjs), relative paths, `truncated` when more were left out. */
      text(
        cwd: string,
        query: string,
        opts?: {
          limit?: number;
          /** a whole word, case-sensitive */
          word?: boolean;
          /** `query` is a pattern, case-sensitive */
          regex?: boolean;
          /** only files of these extensions, minified ones left out */
          extensions?: string[];
          /** a window's newer search stops the older one of the same lane; an empty query only stops it */
          lane?: string;
        },
      ): Promise<{ matches: { path: string; line: number; column: number; text: string }[]; truncated: boolean }>;
    };
  }
}
