# Terminal split panes and restore

The embedded terminal (the bottom panel, `src/components/panels/TerminalPanel.tsx`, and the side pane's terminal
tabs) runs each shell in its own pty (`electron/platform/pty.cjs`). A tab can hold several panes, and the bottom
panel's tabs come back after a window reload or an app restart.

## Split panes

- A tab's layout is a binary tree of panes (`src/lib/terminalLayout.ts`): each split is side by side (`row`) or
  stacked (`column`) with a ratio between 0.1 and 0.9. `TerminalSplit.tsx` draws the panes flat, each keyed by its
  pane id, so splitting or closing never remounts another pane's terminal or restarts its shell.
- Each pane is its own shell under a stable id, which is its pty id. The tab's first pane keeps the tab's id, so an
  agent's `run_in_terminal`, `read_terminal` and `stop_terminal_tab` keep addressing the pane they opened. A pane the
  user adds gets a new id that no chat opened, so agents cannot type into it, and typing in one pane does not
  give its neighbours to the user.
- A new pane is a login shell in the tab's folder. In a machine's tab (ssh) it opens ssh to the same machine and
  folder. The tab's own command or startup input runs only in its first pane.
- Shortcuts are listed in [keyboard-shortcuts.md](keyboard-shortcuts.md). Clicking or focusing a pane makes it the
  focused one. Dragging a divider resizes its split, one placement per frame, and the ratio is committed on release
  (`src/lib/edgeDrag.ts`).
- Closing a pane (⇧⌘W) ends its shell and gives its space to its sibling. Focus moves to the pane before it.
  Closing the last pane closes the tab. A pane whose shell exits leaves the split; when the last pane's shell
  exits, the tab behaves as a one-pane tab did before (the bottom panel marks it exited, the side pane closes it).
- `stop_terminal_tab` with `close: true` on a tab the user split ends only the agent's own pane and leaves the
  user's panes and the tab open (`src/store/windowPanes.ts`).
- The phone's terminals (`electron/remote/mirrorPty.cjs`) are their own shells under `remote:<pair>:<stream>` keys,
  so they cannot collide with any panel pane.

## Restore after a reload or restart

A pty cannot outlive the app, so no shell or command comes back. Instead, each bottom-panel tab comes back with its
layout, focused pane, title and folder. Each pane starts a fresh login shell in that folder under its earlier lines,
dimmed, followed by a `restored after restart` line. Nothing is typed or run again.

- **What is kept:** this Mac's login-shell tabs only, a tab whose shell had exited included (it comes back with a
  live shell). A machine's ssh tab and any tab started for a command are never
  kept, because bringing them back would run that command again. The side pane's terminal tabs are not kept yet.
- **Lines:** the last 1000 lines of each pane's normal buffer, as plain text (not a full-screen program's screen),
  at most 64K characters per pane. Main strips control characters and escape sequences when it saves and reads them, so a
  hand-edited file cannot drive the terminal.
- **File:** `userData/terminal-restore.json`, mode 0600, at most 2 MiB counted in UTF-8 bytes. When it would be
  larger, the oldest windows' lines go first, then whole older records. At most 20 tabs and 16 panes per tab are
  kept. A tab whose folder name holds a control character is not kept. Titles and the restored line's folder names
  are shown with control characters removed.
- **When:** each window saves its record when its tabs or layout change, every 5 seconds while the window is
  shown, when the window hides, on `pagehide` and when the panel is hidden. Main writes the file 2 seconds after a
  change and again at `will-quit`. A quit or reload loses nothing. After a crash, up to about 5 seconds of output
  can be missing from a shown window, and everything printed since it hid from a hidden one.
- **Who gets it back:** a reloaded window, or a panel hidden and shown again, gets its own record back first.
  Otherwise the panel gets the newest record left by an earlier run or by a window that closed since. A closed
  window's record is left the same way, because closing the last window is how Windows and Linux quit. Each record
  is handed out once, so two windows never restore the same tabs. A panel that unmounts before its read finishes
  gives the record back as it was kept. Closing the last tab keeps nothing. At most 8 records are kept, the oldest going first, each for at most 7 days.
- **Idle:** a window sends its record only when it changed, so an idle panel writes nothing.
- **Deleted folder:** if a tab's folder no longer exists, its shells start in the home folder and the restored line
  says which folder is gone.
- **Remote chats:** a chat on a machine has no kept tabs of its own. Its panel can still show this Mac's restored
  tabs beside the machine's fresh ssh tab, and a machine with no ssh from this Mac starts no shell of its own.
