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
- In the side pane a terminal takes the keyboard as it comes on screen only in the tab the person asked for, the one
  their last change put in front (`src/store/unaskedPanes.ts`): they opened it, picked it, split it, stepped to it or
  closed what stood before it. One that comes otherwise leaves the keyboard where it is: an agent opened it or closed its
  own tab, a turn or a shell ended, or it came back with its chat, where the message box has the keyboard. The rest of a
  message would go into the shell, and its Enter would run it. Code that changes the side pane for anybody but the
  person does so inside `unasked(() => …)`.
- A new pane is a login shell in the tab's folder. In a machine's tab (ssh) it opens ssh to the same machine and
  folder. The tab's own command or startup input runs only in its first pane.
- Shortcuts are listed in [keyboard-shortcuts.md](keyboard-shortcuts.md). Clicking or focusing a pane makes it the
  focused one. Dragging a divider resizes its split, one placement per frame, and the ratio is committed on release
  (`src/lib/edgeDrag.ts`).
- A pane moves by its handle, a small grip on the strip at its top (shown on hover and focus, over no line of the
  shell). Over another pane the tinted half shows where it would go; over another terminal tab's name that tab opens
  after half a second and takes the drop; past the last tab it becomes a tab of its own. Its terminal, shell, running
  command, scrollback and open find bar go with it (`src/lib/terminalHandover.ts`), and the shell is told its new size
  after the drop. Escape, or a drop anywhere else, changes nothing. A tab whose last pane left closes without asking. A
  place that would leave a pane under a tenth of the tab, or nest splits deeper than a layout is kept, is no target.
  Panes move within one surface (the side pane's tabs, or the bottom panel's). The same by key: "Move terminal pane
  left / right / up / down", without default keys.
- Closing a pane (⇧⌘W) ends its shell and gives its space to its sibling. Focus moves to the pane before it.
  Closing the last pane closes the tab. A pane whose shell exits leaves the split; when the last pane's shell
  exits, the tab behaves as a one-pane tab did before (the bottom panel marks it exited, the side pane closes it).
- In the side pane a command that failed stays with the lines that say why, and a project's action stays with what it printed, until its
  pane is closed: beside other panes and in another tab too (`Tab.keep`). "Open terminal" passes over a tab with nothing else in it.
- A chat that takes the screen docks the window with the chat alone (`src/lib/docked.ts`). The panels beside it are hidden, never
  unmounted: their shells, commands and browser pages go on, and both panels come back at their size. Meanwhile the title bar has no
  button for them, and a command that would hide, close or resize one does nothing (`besideWhileDocked`); one that opens a panel has it there
  afterwards.
- `stop_terminal_tab` with `close: true` on a tab the user split ends only the agent's own pane and leaves the
  user's panes and the tab open (`src/store/windowPanes.ts`).
- The phone's terminals (`electron/remote/mirrorPty.cjs`) are their own shells under `remote:<pair>:<stream>` keys,
  so they cannot collide with any panel pane.

## Find

⌘F (Ctrl+Shift+F on Windows and Linux) with a terminal focused opens a find bar at the top right of that pane; it
also works in a terminal chat and in the other embedded terminals. ⌘F anywhere else keeps its meaning.

- It searches the pane's whole scrollback over xterm's buffer (`src/lib/terminalSearch.ts`): wrapped rows are read as
  one line, and wide letters are counted in cells. The current match is scrolled to and selected. The newest 5000
  matches are counted ("5000+" past that).
- Return and Shift-Return, and the browser pane's find-next and find-previous keys, step through the matches. While
  the bar is closed those keys belong to the program in the terminal.
- New output updates the count and keeps the current match without moving the view. Clearing or resetting the terminal
  drops the mark. Escape closes the bar and returns the focus to the terminal.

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
- **Closing:** closing a terminal that is running a command asks first, and so does hiding the bottom panel, which ends
  its shells; idle shells end without asking. A terminal started for a command counts while that command lives. Windows
  cannot tell, and does not ask. Closing the window and quitting ask the same line once, unless Confirm before quitting
  is set to never; a restart to update asks its own question instead. A shell on a machine over ssh is not asked about.
- **Deleted folder:** if a tab's folder no longer exists, its shells start in the home folder and the restored line
  says which folder is gone.
- **Remote chats:** a chat on a machine has no kept tabs of its own. Its panel can still show this Mac's restored
  tabs beside the machine's fresh ssh tab, and a machine with no ssh from this Mac starts no shell of its own.
