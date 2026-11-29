// The bottom terminal panel's tabs as they are kept for a reload or the next start, and back: plain shells only, each pane's
// lines read from its terminal; a machine's (ssh) tab is never kept, since bringing it back would run ssh again.
import type { Terminal } from '@xterm/xterm';
import { native } from '../../lib/native';
import type { SavedTerminals, SavedTerminalTab } from '../../lib/native/terminals';
import { noteIgnored } from '../../lib/ignored';
import { leaf, panesOf, parseLayout, type PaneNode } from '../../lib/terminalLayout';
import { restoredText, terminalLines } from './TerminalSplit';
import type { Tab } from '../../session/terminalTransport';

/** The record a window keeps for its bottom panel (electron/platform/terminalRestore.cjs). */
export const SURFACE = 'bottom';

/** A bottom-panel tab: a shell tab with its split panes and, once restored, the text each pane showed before. */
export type PanelTab = Tab & {
  layout?: PaneNode;
  focused?: string;
  /** what each restored pane shows before its shell (restoredText) */
  restored?: Record<string, string>;
  /** each restored pane's kept lines, kept again while its terminal has not drawn them yet (xterm writes later) */
  kept?: Record<string, string>;
};

/** Whether a tab is kept: a login shell of this Mac. A command's tab (a machine's ssh) would run it again. */
export const keeps = (t: PanelTab) => !t.command && !t.where;

/** The tabs to keep, each pane's lines from its terminal, or the lines it last had when its terminal has just gone. */
export function savedTerminals(
  tabs: readonly PanelTab[],
  active: string | null,
  lines: (pane: string) => string | undefined,
): SavedTerminals {
  const kept = tabs.filter(keeps).map((t): SavedTerminalTab => {
    const layout = t.layout ?? leaf(t.id);
    const scrollback: Record<string, string> = {};
    for (const pane of panesOf(layout)) {
      const text = lines(pane) || t.kept?.[pane];
      if (text) scrollback[pane] = text;
    }
    return { id: t.id, cwd: t.cwd, title: t.title, layout, focused: t.focused ?? panesOf(layout)[0], scrollback };
  });
  return { active: kept.some((t) => t.id === active) ? active : (kept[0]?.id ?? null), tabs: kept };
}

/** The tabs a saved record brings back: fresh shells in their folders, each pane under its old lines and the line saying so. */
export function restoredTabs(saved: SavedTerminals | null): { tabs: PanelTab[]; active: string | null } {
  const tabs = (saved?.tabs ?? []).flatMap((t): PanelTab[] => {
    const layout = parseLayout(t.layout) ?? leaf(t.id);
    const restored: Record<string, string> = {};
    for (const pane of panesOf(layout)) restored[pane] = restoredText(t.scrollback?.[pane] ?? '', t.cwd, t.missing);
    return [{ id: t.id, cwd: t.cwd, title: t.title, layout, focused: t.focused, restored, kept: t.scrollback ?? {} }];
  });
  return { tabs, active: tabs.some((t) => t.id === saved?.active) ? (saved!.active as string) : (tabs[0]?.id ?? null) };
}

/** A taken record as it was kept: a tab whose folder was gone goes back with that folder, not the home folder it would start in. */
export function untaken(saved: SavedTerminals): SavedTerminals {
  return { ...saved, tabs: saved.tabs.map(({ missing, ...t }) => (missing ? { ...t, cwd: missing } : t)) };
}

/** The window's saved record, taken once; null when there is none or the bridge cannot give it. */
export function takeSaved(): Promise<SavedTerminals | null> {
  return Promise.resolve()
    .then(() => native.terminals.take(SURFACE))
    .catch((e) => {
      noteIgnored('read the terminals kept from before', e);
      return null;
    });
}

export function saveTerminals(record: SavedTerminals) {
  try {
    native.terminals.save(SURFACE, record);
  } catch (e) {
    noteIgnored('keep the terminals for the next start', e);
  }
}

/** Each pane's terminal while it is open, and the lines it had once it closes (its tab may still be kept). */
export function paneLines() {
  const terms = new Map<string, Terminal>();
  const last = new Map<string, string>();
  return {
    set(pane: string, term: Terminal | null) {
      const was = terms.get(pane);
      if (term) terms.set(pane, term);
      else if (was) {
        last.set(pane, terminalLines(was));
        terms.delete(pane);
      }
    },
    lines(pane: string) {
      const term = terms.get(pane);
      return term ? terminalLines(term) : last.get(pane);
    },
  };
}
