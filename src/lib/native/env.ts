// window.native.env's types (environment setup scripts), merged into NativeApi; the calls are declared in electron/bridge/env.cjs.
import type { ResolvedEnvironment } from '../environments';

export interface SparsePreset {
  id: string;
  name: string;
  directories: string[];
}

declare module '../native' {
  interface NativeApi {
    env: {
      /** Run a setup or cleanup script in the login shell (through a pty). */
      runScript(cwd: string, script: string): Promise<{ exitCode: number; output: string }>;
      /** Write <root>/.codex/environments/environment.toml. */
      write(root: string, text: string): Promise<{ ok: boolean; error?: string }>;
      /** Where the project's environment config comes from and what it says (electron/platform/environmentSource.cjs). */
      resolve(root: string): Promise<ResolvedEnvironment>;
      /** Write environment.toml from the project's Conductor config; refused when one exists. */
      convert(root: string): Promise<{ ok: boolean; file?: string; error?: string }>;
      /** Allow the orca.yaml script waiting for approval, when `hash` is still its text's. */
      approve(root: string, kind: 'setup' | 'cleanup', hash: string): Promise<boolean>;
      /** The project whose setup script the new worktree at `dir` went without (nobody was there to approve it), or null. */
      skippedSetup(dir: string): Promise<string | null>;
      clearSkippedSetup(dir: string): Promise<boolean>;
      /** The project's sparse checkout presets, by name (electron/platform/worktreeSparse.cjs). */
      sparsePresets(root: string): Promise<SparsePreset[]>;
      /** Add a preset, or replace the one with `id`. */
      sparseSave(
        root: string,
        draft: { id?: string; name: string; directories: string[] },
      ): Promise<{ ok: true; preset: SparsePreset } | { ok: false; error: string }>;
      sparseRemove(root: string, id: string): Promise<boolean>;
      /** A running script's output so far (its tail), by the folder it runs in. */
      onScriptOutput(cb: (e: { cwd: string; output: string }) => void): () => void;
    };
  }
}
