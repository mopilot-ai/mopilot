// window.native.terminals's types (the terminal panel's restore), merged into NativeApi; the calls are declared in electron/bridge/terminals.cjs.
import type { PaneNode } from '../terminalLayout';

/** One tab as it is kept: its folder, title, split layout, the pane in focus and each pane's text (plain lines). */
export type SavedTerminalTab = {
  id: string;
  cwd: string;
  title: string;
  layout: PaneNode;
  focused: string;
  scrollback: Record<string, string>;
  /** the tab's folder, gone when it came back: its shells start in the home folder (`cwd`) instead */
  missing?: string;
};
export type SavedTerminals = { active: string | null; tabs: SavedTerminalTab[] };

declare module '../native' {
  interface NativeApi {
    /** The terminal panel's tabs kept in userData for a reload or the next start (electron/platform/terminalRestore.cjs). */
    terminals: {
      /** This window's own record for `surface` after a reload, else one an earlier run left; each comes back once. */
      take(surface: string): Promise<SavedTerminals | null>;
      /** The window's tabs for `surface` now. */
      save(surface: string, record: SavedTerminals): void;
      /** Bytes of the lines kept for stopped terminals (earlier runs, closed windows), and letting them go. */
      stoppedBytes(): Promise<number>;
      clearStopped(): Promise<void>;
    };
  }
}
