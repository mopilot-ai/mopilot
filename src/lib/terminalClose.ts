// Terminals that close or have ended: one with a command still running goes only once the person agrees, and one whose command ended may stay to be read.

import { native } from './native';
import { noteIgnored } from './ignored';
import { leaf, panesOf, type PaneNode } from './terminalLayout';

export const RUNNING_QUESTION = 'A command is still running in this terminal. Close it anyway?';

/** The shells of the side pane's tabs among `tabs`: each terminal tab's panes. */
export const terminalPtys = (tabs: readonly { kind: string; id: string; termLayout?: PaneNode }[]) =>
  tabs.flatMap((t) => (t.kind === 'terminal' ? panesOf(t.termLayout ?? leaf(t.id)) : []));

// panes whose command has ended while its lines stay on screen (a pane's id is never used again)
const ended = new Set<string>();
export const noteEnded = (pane: string) => void ended.add(pane);
/** Whether `tab` is a terminal with a shell or a command in it, not only what an ended command printed. */
export const isLiveTerminal = (tab: { kind: string; id: string; termLayout?: PaneNode }) =>
  terminalPtys([tab]).some((pane) => !ended.has(pane));

/** Runs `close` for the terminals `ptys`, after asking when any of them is running a command; at once when there is none. */
export async function closeTerminals(ptys: readonly string[], close: () => void): Promise<void> {
  if (!ptys.length) return close();
  // one that cannot be read (its shell is on a machine, or already gone) is closed as asked
  const running = await Promise.all(
    ptys.map((id) =>
      Promise.resolve()
        .then(() => native.pty.running(id))
        .catch((error) => {
          noteIgnored('read whether a command runs in a closing terminal', error);
          return false;
        }),
    ),
  );
  if (!running.includes(true) || window.confirm(RUNNING_QUESTION)) close();
}

/** The shells of the bottom panel, which hiding it ends; the panel tells them while it is mounted. */
let panelShells: () => string[] = () => [];
export function tellPanelShells(read: () => string[]) {
  panelShells = read;
  return () => {
    panelShells = () => [];
  };
}

/** Hides the bottom panel: after asking when one of its shells is running a command. */
export const hideTerminalPanel = (hide: () => void) => closeTerminals(panelShells(), hide);
