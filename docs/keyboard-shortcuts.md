# Desktop keyboard shortcuts

MoPilot uses the applicable Codex desktop defaults documented in OpenAI's
[Commands reference](https://learn.chatgpt.com/docs/reference/commands) (reference checked October 15, 2026).
The shared `shared/shortcuts.mjs` catalog owns default keys, aliases, platform differences,
focus scopes and the deferred feature list. Settings → Keyboard shortcuts shows the effective bindings.

## Supported behavior

- App navigation, new/standalone/temporary/quick chats, chat organization, displayed sidebar and recent-chat
  selection, settings, command menu, file search, activity and attention navigation use existing MoPilot actions.
- The command menu uses the existing search palette. Typing `>` lists only actions: the open chat's (pin, rename, archive, fork, mark unread, copy link, regenerate title, switch agent, change model or effort, compact, open folder), every app action of this catalog that acts outside a browser page or a terminal, the themes and the Settings pages. Each row shows its key; one that can't run now is dimmed with why. Rows run the handlers the menus and keys run (`src/session/actionCatalog.ts`). With nothing typed it lists the last eight searches, each removable.
  Search chats remains separately assignable without a default binding.
- Model and project picker commands target the focused composer, including side chats. Admitted ACP chats
  open their existing model/configuration picker, or explain when no choices are available. Project selection
  changes the existing new-chat project target. It does not move an existing chat to a different project.
- The model picker's harness list (on This Mac and on a machine) opens with a search field focused: typing filters
  the models of every agent by name, id and provider, forgiving a typo; the field is a combobox, so arrows and Return
  work from it and a screen reader hears the highlighted row. Older models an agent marks are folded behind a row
  while searching; an empty field lists every favorite, older ones included. A letter or digit typed on the picker's
  first view (the effort panel) opens the list with that text already in the field. While an agent's models load or
  could not load, its results say so in a line, and "No models found" waits for every agent. A star pins a model to
  Favorites at the top (`modelFavorites`, shared by every chat). A favorite is kept under the agent id and the
  model id, so This Mac and a machine share it where the id is the same (Claude Code, Codex and ACP agents list the
  ids their CLI reports on both); a model the machine lists under another id, or the Host's own "default" entry,
  is not matched. While the list is open ⌘1 to ⌘9 (Ctrl elsewhere) pick the first nine rows shown instead of going
  to chat 1 to 9; a pick goes through the same switch flow as a pick from the agent's own list.
- The environment shortcut runs the first configured action through the same project ownership rules and
  terminal operation as the chat menu. A changed chat or project invalidates a pending environment read.
- Previous/next selects pane tabs while the workspace owns focus, and chats otherwise. Close closes the
  focused workspace tab, or the window when no workspace tab owns focus. Close-other-tabs leaves other chats'
  tabs alone. Reopen closed tab (⇧⌘T; Ctrl+Shift+T elsewhere, from a page or a shell too) brings back the chat's last
  closed tab, as [browser.md](browser.md#reopen-a-closed-tab) says. Full view and layout cycling use MoPilot's existing
  hidden, split and full pane states.
- Recent chats (⌃Tab and ⌃⇧Tab; Ctrl+Tab elsewhere, both rebindable) switch in visit order: while Control is held a
  list of up to nine chats this window visited shows after a moment, Tab and Shift-Tab move and wrap, releasing Control
  or clicking opens one, and Escape or the window losing focus changes nothing. Archived, deleted, snoozed and MoMo's
  chats are left out. A quick press flips to the chat before. While the workspace owns focus the keys step through its
  tabs. The order is kept per window and survives a reload. Previous/next chat keep their other keys.
- The mouse's back and forward buttons, and on a Mac the swipe the system setting enables, run Back and Forward. Over a
  page in the browser pane they turn that page's history.
- Previous and next prompt (⌥⌘↑ / ⌥⌘↓; Ctrl+Alt elsewhere) scroll the open chat to your own prompts, leaving the
  composer's draft and caret alone. The turn rail's search lists those prompts and filters them as you type.
- Browser address, history, reload, reload without cache, URL copying and annotation shortcuts apply to
  the visible built-in browser pane, for both native views and guest pages. In a browser, URL copying takes
  precedence over working-directory copying. Browser chrome commands do not control external Chrome.
  Separate guest popup windows retain page input and do not forward pane shortcuts to their opener;
  return to the pane to use its toolbar shortcuts.
- Move to background remains assignable without a default, preserving shell Ctrl+B input.
- Terminal clear clears xterm scrollback without sending input to the shell. Ordinary terminal input stays
  with xterm. Toggling a right-pane terminal preserves its existing shell.
- Find in terminal (⌘F; Ctrl+Shift+F elsewhere) applies to the terminal holding focus; ⌘F elsewhere stays find in chat
  or in the page. See [terminal.md](terminal.md).
- Terminal split right (⌘D; Ctrl+Shift+D elsewhere), split down (⇧⌘D; Alt+Shift+- elsewhere), close pane (⇧⌘W)
  and focus next/previous pane (⌥⌘] / ⌥⌘[; Alt+Right / Alt+Left elsewhere, since Ctrl+Alt is AltGr there) apply to
  the terminal tab holding focus, in the bottom panel and the side pane. The focus keys stay the shell's in a tab of
  one pane. ⇧⌘D is also the environment action's menu key: in a split-capable terminal it splits; in a terminal
  with no split owner (a sign-in, an install log) it stays the environment action, and the other split keys pass to
  its program. See [terminal.md](terminal.md).
- In the composer, ⌘⇧V (Ctrl+Shift+V elsewhere) pastes the clipboard as plain text inline whatever its size, and so does
  Edit → Paste and Match Style (⌥⇧⌘V). The composer reads the clipboard and inserts it itself, because nothing in the
  Edit menu answers to ⌘⇧V on a Mac and Chromium would otherwise paste twice on Windows and Linux; it is not a catalog
  action. A plain paste of many lines goes in as the editor's own blocks in one edit (one undo step); over 1 MB it is refused with
  a line that points only to what can work (attach with ⌘V up to 8 MB). A plain ⌘V of 32 KiB or more of text becomes a "Pasted text" file chip instead. The file is kept private in
  `<userData>/pasted-text` (an unsent one for 30 days, not the temp folder macOS empties after three), and a sent
  message copies it into its chat's folder beside the sent pictures, where it goes with the chat. A chip whose file is
  gone says so and is not sent; the sent message and a queued row show the same chip. A chat's agent reads a kept file of
  its own chat (or of a chat it was forked from) without a permission card, never another chat's. Text that enters the composer by paste, drop, a quoted selection or an agent-question
  answer loses invisible characters that can carry hidden instructions (`shared/hiddenCharacters.mjs`), with a short notice.
- Voice shortcuts target the active composer and share its cancellation and cross-harness confirmation flow.
- Composer flow keys target the focused composer, as the voice ones do. Stash prompt (⌃⇧S; Alt+Shift+S elsewhere) parks
  the draft with its images, files and chips and clears the box; the counter beside the composer's chips (or Open
  stashed prompts, unbound by default) lists them to restore or delete. The stash is shared by every chat and kept on
  this device; it owns the files it holds (a pasted, sketched or annotated picture and a large pasted
  text are copied into the app's own data folder when parked, back to where they were on restore, and deleted with the entry). Restoring into a box with text
  adds after it, never over it, and goes into the chat it was asked for or stays parked. An entry remembers the computer
  its files are on: restored in a chat on another computer, its file chips are left out, by name. A stashed goal comes
  back as a goal into an empty box. Send and go to the next chat and Send and
  start a new chat have no default key, because Enter and ⌘Enter are the send keys and the Send keys setting says which;
  they send as Enter does and move on only once the message went out, to the first chat in sidebar order that Next chat
  needing attention would pick. Open effort picker (⌃⇧E), Raise effort (⌃⇧.) and Lower effort (⌃⇧,) act on the chat's
  model picker for an agent that has effort levels and do nothing for one that has none or while Auto picks the effort;
  the model button shows the new level. With nothing typed, the send key sends the first queued message now (a steer
  where the agent takes one). With two or more queued messages that can join, the queue's Send all button merges them
  in order into one message with every attachment (a skill chip keeps its place), in the main process, and sends it (this
  Mac's queue only). Only the user's own plain messages of the same turn options join: never a plan, a goal, a compact,
  a note, a message nobody typed, or one that is held.
  `/plan <text>` turns Plan mode on and sends the text as a plan turn; `/plan` alone still toggles it. The microphone
  button's tooltip shows the dictation shortcut in use.
  In a chat of another agent (opencode, Cursor, Qwen, Copilot, codex-acp) the command is there when the agent has a plan
  mode its session offers and lists no `plan` command of its own, which would get the line instead.
- Font shortcuts change the existing chat font-size preference. Native full screen, quit and editor
  undo/redo remain provided by Electron. Composer prompt recall and approval Enter/Escape remain provided
  by their existing owners, including the additional confirmation required for destructive approvals.

In a file view with focus: F12 goes to the definition, ⇧F12 (Shift+F12) finds references, ⌃⇧O (Ctrl+Shift+O) opens
the outline, ⌃- and ⌃⇧- (Alt+Left and Alt+Right off the Mac) go to the previous and next place, and ⌃G goes to a line.

## Customization and ownership

A saved custom binding replaces all default aliases for its action; removing a binding disables every
alias. Restore default removes that override. Existing customizations are preserved. A custom binding
wins over a conflicting default in the same scope. New conflicting edits are rejected in Settings and
again by the authoritative preference writer, so stale windows cannot introduce conflicts. New assignments
also reserve system editing, quit, hide, minimize and full-screen keys. Legacy overrides remain saved;
when they overlap system roles, the app action replaces the role accelerator. Editing combinations
use renderer dispatch outside text controls and retain native editing inside inputs and browser pages.

Bindings are saved independently per action. Accepted writes reach every window only after persistence.
A failed save leaves the recording and an error available for retry. Contextual browser and terminal
bindings can share a key with app actions; only the current owner handles the key. Native menu and renderer
handling share the catalog, and repeated one-shot keys, IME composition and modal controls do not trigger
background actions. Shortcut hints follow effective bindings rather than restating defaults.

## Deferred equivalents

These reference capabilities need additional product behavior and have no substitute default binding:

- Recent-model history.
- Application-action undo and redo (ordinary editor undo/redo remains available).
- Browser address focus is supported; go to line is the file view's own ⌃G.
- Shareable chat links and conversation-path copying across harnesses.
- Switching among Chat, Work and Codex surfaces.
- Appshots.

Cmd/Ctrl+F finds in the chat on screen, not across chats. This is shortcut compatibility for existing
MoPilot features, not a claim of complete Codex interaction parity. Real-app verification belongs to release validation under AGENTS.md.
