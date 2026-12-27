# Terminal chats

A terminal chat runs a coding agent's own CLI as a MoPilot chat. Use it for an agent with no ACP or SDK support, or for
Claude Code or Codex when you want the agent's own terminal UI. It is a basic tier with reduced capabilities, and it
says so instead of pretending to be a structured chat. The tier as the harness picker and Settings present it is in
the [harness matrix](harness-matrix.md#terminal-tier).

## What a terminal chat is

- **Kind and id.** The harness family is `terminal`. A segment's kind is `terminal:<agent>`, and its key is
  `terminal:<agent>:<uuid>`. A chat started in terminal mode uses that key as its stable MoPilot chat id
  (`electron/platform/chats.cjs` `firstSegment`). `<agent>` is a preset id (`shared/terminalAgents.mjs`
  `TERMINAL_PRESETS`) or a user command's `u-…` id from `prefs.terminalAgents`, so a kind never has a second colon.
- **Launch.** A segment fixes what it runs when it is made: the preset's binary and arguments, or the user's command
  text (`TerminalLaunch`, saved in its record). Editing or removing the preset or command later does not change a
  chat that already exists. A user command runs through the login shell (`-lc`, or PowerShell `-Command` on Windows),
  so it gets the shell's PATH, aliases and quoting.
- **Account.** An agent MoPilot also runs as a chat starts on the account picked for it in MoPilot, the same one a chat
  on that harness uses (`electron/app/ipc/terminalChats.cjs` `accountEnv`). Claude Code gets the config folder of the
  chosen login (`CLAUDE_CONFIG_DIR`), or the key or gateway it bills when one is set. Codex gets the chosen login's
  `CODEX_HOME`. Other agents have no MoPilot account and sign in on their own. A failure to read the account starts the
  agent on its own login.
- **After a switch.** Each start keeps a hash of the account environment it spawned with (memory only). When the person
  switches the Claude Code or Codex login, a toast counts the running terminals on this Mac whose hash differs and offers
  Restart (`electron/harness/terminal/accountRestart.cjs`): the click recomputes, restarts each at its size with its
  scrollback, and resumes the conversation only when the new account has it. A terminal that has named no session yet
  (Codex names its thread when a turn completes) has nothing to reopen and is counted as starting over.
- **Ownership.** Main owns the pty (`electron/harness/terminal/chats.cjs`). It outlives any window, and every window
  attaches to the same one through `terminalChats:*` IPC. A view replays the kept output, then takes each later chunk
  exactly once, using the output length every data event carries (`src/session/harness/terminal.ts`
  `terminalTransport`). Every view answers the agent's terminal queries (cursor position, device attributes), so main
  drops the same answer arriving again within 250 ms. A window names only the folder when it makes a terminal: which
  chat it belongs to and what it resumes are main's to decide.
- **Persistence.** Each terminal has a folder under `<userData>/terminal-chats/<key>`, holding its record, its
  scrollback (capped at 512 KB and cut at a line start) and the events file its hooks append to. Files are owner-only.
  A record that cannot be read is listed as nothing and is never rewritten.

## Status

- **Without hooks**, a chat is idle, running or exited. A running agent is never shown as working.
- **Claude Code** gets MoPilot's hooks through `--settings`, which run beside the user's own hooks. SessionStart names
  its session. UserPromptSubmit and PostToolUse mean working, Notification means waiting for you (except the idle
  reminder, `idle_prompt`, which changes nothing), and Stop means done.
- **Codex** gets MoPilot's notify program through `-c notify=`. `agent-turn-complete` means done and names its
  thread. This replaces any notify program the user configured, for that session only. Codex reports nothing when a
  turn starts, so each `done` is announced, and Enter typed after one returns the chat to plain running.
- **Session ids.** A session id is taken only when it is letters, digits, `.`, `_` or `-` and does not start with a
  dash (`sessionIdOf`). It becomes a resume argument, and anything in the terminal could write the events file.
- **Reporting.** A hook runs `terminal-hook.sh` (`terminal-hook.ps1` for Codex on Windows), which appends one JSON line
  to the file `$MOPILOT_TERMINAL_EVENTS` names. Main reads the new bytes every 500 ms while the agent runs, and again
  when it exits. A line that is not JSON is noted and skipped, and a partial last line waits for its newline.
- **Sidebar row.** The row reads working or waiting only while the process runs and its hooks say so.
- **Done and exit.** When the agent finishes (done) or exits, main sends the turn notification. If no focused window
  shows the chat, main also marks it unread in the chat's meta. Waiting sends the needs-you notification. Exits caused
  by quitting MoPilot are not announced.

## Lifecycle

- **New chat.** A new chat's + menu has a "Start in a terminal" section. It lists the presets whose binary is on the
  login shell's PATH, plus the user's own commands (Settings → Harnesses → Terminal agents). The harness picker lists
  no terminal agents. Picking one makes the chat in the draft's folder, project or worktree and starts its agent at
  once. A terminal chat needs no first message, and it refuses a temporary draft, saying why.
- **On a machine.** With a machine picked for the draft (the Run on chip), the agent runs there: the terminal stays on
  this computer and runs `ssh -t` to the machine, whose login shell changes into the folder picked there and runs the
  agent's command (`shared/terminalAgents.mjs` `machineLaunch`). The launch is fixed in the chat's record like any
  other, with no hooks and no resume, since neither reaches a machine. Only a machine added over ssh can have one; the
  chat's row and scrollback are this computer's.
  The + menu's section then lists what that machine can run: the user's own commands, and each preset whose agent the
  machine lists as installed, whatever this computer has (`TerminalRows.tsx` `terminalAgentThere`). A machine this
  computer has no ssh to is offered none.
- **Restart.** After MoPilot restarts, a terminal chat shows its saved scrollback and reads Not running. Nothing starts
  by itself. Start again runs the same launch, signed in as a new run is.
- **Resume.** Resume leads the choices only when the agent still has the conversation (`resumable`): Claude Code's
  transcript is in a project folder of the config folder it runs with, Codex's rollout is under its home
  (`electron/harness/terminal/sessions.cjs`). The conversation is the one the agent printed on its way out
  (`claude --resume <id>`, `codex resume <id>`), else the session its hooks named; a session the hooks named at start is
  no conversation until its first turn. The resume arguments are built at each start and never saved over the launch.
  Start over then begins a new conversation. A resume that fails within seconds starts a new conversation in the same
  terminal at once, with the failure cleared from the screen.
- **Ended.** A terminal whose process ended takes no input and shows no cursor; only the header's choices act.
- **Quit.** Quitting saves each running terminal's scrollback and exit record synchronously, then ends its process.
  A scrollback save that is still in flight when its chat is deleted does not recreate the folder.
- **Archive and delete.** Archive ends the agent's process and keeps the scrollback for Unarchive. Deleting the chat
  removes its terminal folder.
- **Rename.** A chat's name is kept with its terminal, because no agent names it.

## What MoPilot does not do here

- **Capabilities.** Every semantic is declared `none` with the reason `harness.terminal`, except archive
  (`terminalBindings`). There are no tool cards, approvals, plan, goal, review, model or effort controls, and no
  MoPilot tools, computer use or browser control.
- **Messages.** The turn adapter (`electron/harness/terminalTurns.cjs`) refuses every send, steer and goal with a
  sentence. Peer messaging reads `terminal_chat` from both the availability gate and the adapter's declared
  capabilities. A message to a terminal chat is therefore blocked with "That chat runs in a terminal. Type there
  instead.", and never claimed delivered.
- **History.** Another chat cannot read a terminal chat's history (`unsupported_history_adapter`).
- **Other surfaces.** Linked sessions do not start from, or in, a terminal chat. MoMo does not run in one.

## Change contract

- **Invariant:** a terminal chat shows only what MoPilot knows. Its process runs only when the user started it. Its
  status comes from its agent's hooks or from nothing. No MoPilot surface claims to deliver input into it, read it or
  control it.
- **Owner and invalidators:** the terminal segment's key owns the process, the scrollback and the hook events. A start
  bumps the terminal's generation, so output, exit and events from an earlier process cannot reach the new one. Delete
  retires the key, and quitting retires every process without announcing it.
- **Overlap policy:** starting a terminal that is already running joins it. Writes, resizes and stops go to the
  current process only. Main is the only writer of a record. Hook events apply in file order, and an event that
  changes nothing publishes nothing.
- **Pending, input and failure:** a start that fails returns a sentence, and the chat offers Start again. A failure to
  reset the events file still starts the agent, whose status then goes unheard. A failure to save the record or the
  scrollback is noted, and the next save tries again.
- **Permission source:** the user's own action. Picking the agent, clicking Start or typing in its terminal are the only
  ways anything runs in it. The agent's own permission prompts stay in its terminal.

### Failure scenarios

- **A1–A5 (async):** covered in `tests/terminalChatsMain.test.ts`: a second start joins, a restart's generation
  retires the old process's output and exit, quitting is not announced, and remove clears the timers.
  `tests/terminalChatsStore.test.ts` covers attach racing early data, and views closed before attach settles.
- **A6:** no throttle or cached answer. The 500 ms read and the 1 s save are timers retired at exit and remove (same
  tests).
- **W1–W3 (writes):** covered in `tests/terminalChatsMain.test.ts`: records that are unreadable or belong to another
  folder, scrollback writes that fail, and a record write that fails. Windows never write records.
- **W4:** inapplicable. No new per-process folder or rendezvous: the events path is per chat, and its owner passes it
  in the environment.
- **B1–B3 (external):** hook events that are malformed, partial or unknown, a shorter (restarted) events file, and
  launches and user commands that are malformed (`tests/terminalAgents.test.ts`, `tests/terminalChatsMain.test.ts`).
- **B4–B6:** no request MoPilot sends automatically. The agent's CLI is the user's, and MoPilot calls none of its APIs.
- **I1–I5 (identity):** a terminal key is never read as a Codex thread (`isCodexThread`, `harnessKindOf`). Every
  per-family table answers for `terminal`, covered by `tests/terminalFamilyMain.test.ts`,
  `tests/terminalFamilyStore.test.ts` and `tests/familySteer.invariant.test.ts`.

## Not yet

- Resuming a structured Claude Code or Codex chat's native session in terminal mode, and back, through the harness
  switch (roadmap 1.3), is the next change.
- The Windows hook scripts have not been run on Windows. On Windows, a terminal started with no view attached waits
  about 3 s for ConPTY's start-up query, because no view answers it.
- Views of different sizes showing one terminal resize it in turn. The last one to resize wins.
