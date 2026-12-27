# The `mopilot` command line

`mopilot` lets scripts, terminals and agents outside MoPilot drive the running desktop app. You can list, start, message,
stop, archive and open chats, list a chat's linked sessions, look after worktrees, run and read Terminal-panel commands,
and read or bind a chat's PR monitor. It is the outside counterpart of the tools agents use inside a chat, and it is the
base for later webhook and event triggers.

Nothing listens until the user presses **Install command line tool** in Settings → General. Main keeps that choice per
computer and edition in `<userData>/cli-installed.json`, sealed with the system keychain (`safeStorage`, as the app's other
private files are). A file that does not open, a plain-text one and one sealed with another key all count as "not
installed", and main reads the file only when it is there, so a person who never installs the command never touches the
keychain. No setting or agent tool can write it, and `set_setting` refuses it. Where the system has no real keychain the
row says the tool needs it and nothing listens. Until Install there is no socket, no token and no endpoint file: a person who never uses the
command has no entry point and no cost. **Remove** takes the choice, the socket, the token and the endpoint file away at
once and ends open connections. It is offered for as long as the choice is kept or the app listens, also when the launcher
was deleted or replaced by hand, and it never deletes a file that is not the app's. A launcher already in place is not the choice: pressing Install over the app's own launcher
works. The server can still switch the command off with the `cli.enabled` flag ([feature flags](feature-flags.md)): then
nothing listens and the row is hidden, also for someone who installed it before.

What the seal protects: a program that writes the choice file, or plants a launcher, does not make anything listen. What it
does not protect: a program of the same user that can press Allow in the question below (see the limits there), or read
`endpoint.json`, which the token only keeps other users and stray programs out of. Installing and removing take turns in
main, and only the app's own windows may ask for either.

Editions: the stable and dogfood channels of one app share a data folder, so they share the command. A development build
(or any run with `MOPILOT_USER_DATA`) keeps its own data folder, endpoint and launcher. The launcher names its endpoint
file, so Install in one edition never overwrites or removes another's: the row says whose command it is.

**Windows:** not offered for now. A named pipe can't name its client, so the question below could not say who asks: there
is no row, the install is refused and nothing listens.

## Using it

```text
mopilot chat new --harness <codex|claude|acp:id> [--project <id>] [--model m] [--effort e] [--worktree] <message>
mopilot chat list [--limit n] [--offset n] [--archived]
mopilot chat send <chat> [--model m] [--effort e] [--wait] <message>  # "-" as the message reads stdin
mopilot chat stop <chat>
mopilot chat archive <chat> [--restore]
mopilot session list --chat <chat>
mopilot worktree list --chat <chat> [--refresh]
mopilot worktree clean --chat <chat> [--older-than-days n] [--include-uncommitted]
mopilot terminal run --chat <chat> [--tab id] [--cwd dir] <command line>
mopilot terminal read --chat <chat> [--tab id] [--lines n] [--wait ms]
mopilot pr monitor --chat <chat> [--url <pr url> [--auto-fix] [--address-comments]]
mopilot open <chat>
```

Every command takes `--json`, which prints one object on stdout: `{"ok":true,"result":…}` or
`{"ok":false,"error":{"code":…,"message":…}}`. Without `--json` the command prints a person-readable form. A chat list
prints one `id<TAB>state<TAB>title` row per chat. It waits up to 15 seconds for the agents' own lists, which take a
moment right after MoPilot starts. When one still can't be read, its chats are missing from the rows, and the command says
so: `Missing: claude chats (…)` on stderr, `unavailable` in the result with `--json` (`acp` stands for every agent other
than Codex and Claude Code). Text prints as text. Anything else prints as indented JSON.
`--timeout <seconds>` gives up waiting after that long (`0`: no limit). By default the command waits as long as the
app does, for example while a card waits for the user; `chat send --wait` alone gives up after 30 minutes.

Commands that run for a chat (`session`, `worktree`, `terminal`, `pr`) take `--chat <id>`, or read `MOPILOT_CHAT` when
`--chat` is left out. `mopilot chat list` shows the ids.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | The command ran and failed (its code and message say why), or no answer came within `--timeout` |
| 2 | Usage: an unknown command or option, or a missing argument |
| 3 | MoPilot is not running, or the command was removed (its command line is off) |
| 4 | Refused: the token is wrong, or the command and the app speak different protocol versions |

`chat send --wait` waits for the app's own end of the turn your message starts and prints the agent's reply, its last
message (`--json`: `result.reply`). A completed turn with no text exits 0 and prints an empty line (`result.reply` is
empty). A queued message is waited for behind the turns ahead of it, and a card the turn asks waits for you in the
app. It exits 0 only for a turn that completed with its whole reply and left no card open. Once the message is sent,
its exit code says whether sending it again is safe (`--json` names the exact `error.code`); giving up never stops the
turn. A chat on another machine is refused before anything is sent (`wait_unsupported`).

| `--wait` exit | Meaning | `error.code` | Send it again? |
| --- | --- | --- | --- |
| 0 | Completed, with its whole reply and no card left open | | |
| 1 | Failed, stopped or cut off at a length, step or usage limit; or the app refused the send | `turn_not_finished`, `turn_cut_off`, `turn_failed`, `wait_unsupported`, the send's own refusal | Read the chat first |
| 20 | MoPilot never took the message: the time ran out before MoPilot accepted the connection | `timeout` ("Nothing was sent") | Yes |
| 21 | MoPilot has the message and how it ends is not known: it is still queued or not started and can still run, the time ran out or the app was lost after it took it, or its turn was shared | `still_queued`, `not_started`, `timeout`, `closed`, `joined_turn`, `turn_shared` | No |
| 22 | The turn ended with an approval or question still waiting for you in MoPilot | `awaiting_approval` | No: answer it in MoPilot |

Usage (2), MoPilot not running (3) and refused (4) keep their codes: with those, nothing was sent.

Known limit: if Claude Code starts a turn of its own (a background task finishing) at the very moment your message is
sent, before MoPilot hears of it, the reply `--wait` prints may be that turn's.

## What each command reuses

The command line has no implementation of its own for any action. Each command maps to one existing entry point, in the
exposure policy `electron/cli/policy.cjs`:

- **Chat commands** (`chat new/list/send/stop/archive`, `open`) are requests to the remote service that serves the Chrome
  side panel and paired phones (`electron/remote/service.cjs`, `electron/remote/methods`). The command line is a third
  client kind, `cli`. The service permits it only the methods in `electron/remote/cliMethods.cjs`: `chats.recent`,
  `chat.start`, `chat.send`, `chat.stop`, `chats.archive` and `chat.open`. A script therefore acts as the user does at
  the sidebar. It goes through the same send queue, start checks and harness availability as a phone.
- **Chat-scoped commands** (`session list`, `worktree list/clean`, `terminal run/read`, `pr monitor`) call the
  capability registry's tools: `list_sessions`, `get_storage_usage`, `clean_up_worktrees`, `run_in_terminal`,
  `read_terminal`, `get_pr_monitor` and `set_pr_monitor`. Each call is made as the named chat's own call, on its current
  segment, through `Registry.invoke`. Every rule an agent's call meets still applies: the owner check, hidden tools, the
  host scope, the argument schema, the result screen and the operation log. So does every card the tool asks. Removing
  worktrees waits for the user's approval in that chat. A terminal line asks unless the chat has full access, where
  it runs at once, as an agent's would.

## What a script's chat may do

- **A chat the command line starts is capped, as a phone's is** (`capPermission`, `electron/remote/permissionCap.cjs`): never
  in Full access and never above this computer's ceiling for a phone. A phone is refused when it asks for more; a script's
  chat gets the highest allowed row instead. Every chat it starts gets its own access, also when the user's default is
  already low enough: main writes it to the chat's own saved settings (`meta.config.permission`) before its first message
  runs (`electron/cli/capStart.cjs`, `electron/app/chromePanelCap.cjs`), whatever `--worktree`, `--model` or any other
  argument says. The user's own defaults are never touched, so the same holds for ten starts at once. For an agent over ACP
  the live session is set to the highest known mode that is not above the cap before the first prompt (the rule a
  linked chat's inherited cap uses), or the start is refused (`permission_unknown`) and the chat made for it is removed:
  no half-started chat stays in the sidebar. `chat new` prints only the chat's id on stdout, so `$(mopilot chat new …)`
  is the id; the access it got goes to stderr (`Access: …`) and into the `--json` answer (`result.access`).
- **The cap is for chats the command line starts.** A message sent to a chat that already has Full access runs as if the
  user had typed it, and `terminal run` in such a chat runs at once, as an agent's would. The question says so for that
  reason. A program that is allowed to control this Mac (Accessibility) could press the question's button as well.
- **Messages are marked.** A message the command line sends ends with a line `[Sent from the command line]`, which the
  transcript shows as a small "via command line" mark (live, after a restart and in the chat's export), and the phone's
  rows carry as an optional `via: 'cli'` that an older phone ignores. A card that `terminal run` or `worktree clean` raises
  says "Asked by the command line."
- **`pr monitor --url` stays in the folder's git remotes.** `set_pr_monitor` binds any link from a local chat without
  asking (a machine's chat is asked), so the command line refuses (`not_this_repo`) a pull request that is not in one of
  the chat's folder's git remotes. This is a help against mistakes, not a barrier: an agent can add a remote to its own
  checkout. A fork's pull request into its upstream is refused too, and the refusal says to bind it in the app.

## Exposure policy

- Only the commands in `COMMANDS` run. Any other name is refused with `not_exposed`.
- Each command lists the arguments it takes. Any other argument is refused with `bad_args` before anything runs, so a
  caller can't add a permission, an account, a harness switch or a native message id. Values are type-checked and
  length-limited. The remote schema and each tool's schema then check them again.
- `NEVER` lists methods and tools the table must not reach: card answers, harness and account switches, unpairing,
  permission and setting changes, folder grants and desktop control. `tests/cliPolicy.test.ts` holds the table to this
  list and to `CLI_METHODS`.
- A chat kept apart from the coding side (MoMo's) is never one the command line acts for, and `momo.*` methods are not
  permitted to the `cli` client.
- No command answers an approval or raises a permission. A command that needs the user's approval shows its card in the
  app and waits for it.

## Transport and authentication

- **Endpoint.** While the command is installed (and the flag is on), main listens on a Unix socket `s.sock` in a fresh `mpcli-*` folder under the
  temporary directory. The folder is `0700` and the socket is `0600` (`electron/platform/privateSocket.cjs`), so another
  user can't connect to it. The folder holds an `owner` file with main's pid: at start main removes `mpcli-*` folders of
  this user whose owner process is gone (and only those; a folder without an owner file goes only when nothing listens
  on its socket).
- **Discovery.** `<userData>/cli/endpoint.json` holds `{version, address, token, pid}`. The file is `0600`, in a `0700`
  `cli` folder. Main writes it atomically when it listens and removes it when it stops, but only if this run wrote it.
- **Token.** `<userData>/cli/token` holds 32 random bytes in hex. They are made once per install and reused on every
  launch.
- **Handshake.** A client's first line is `{"type":"hello","token":…,"version":1}`. The server compares the token in
  constant time. A wrong token, any other first line, a line that isn't JSON, a line over 1 MiB, or no hello within five
  seconds is refused with `unauthorized`, audited and closed. A client speaking another protocol version is refused with
  `version`. A connection that has not said hello costs almost nothing: at most 32 wait at once (a newer one closes the
  oldest silent one, which is told why, so a crowd of silent connections can't lock the user's own command out),
  and the process check below runs only after a right hello. Refusals of one kind are written to the audit log once per ten
  seconds with a count, so nobody can push older lines out of it. After `welcome`, each line `{"id","command","args"}` gets one answer, `{"id","ok","result"|"error"}`.
- **The token is no protection against an agent.** Any process of the same user can read `endpoint.json`, so the token
  only keeps other users and stray programs out. What keeps an agent out is the process check below, and what stops a
  process that slipped past it is the question after it ([acceptance](acceptance.md) A11.3).
- **Outside the app only.** On macOS and Linux, after a correct token, the server asks the kernel which process is at
  the other end of the socket (the core's `caps.peerPid`) and reads its ancestors (`caps.ancestry`, which stops before
  pid 1). Some peers are refused with `unauthorized` straight away:
  - a process MoPilot started: an agent's shell, a harness, or a shell in the Terminal panel;
  - a peer whose ancestry is only itself (the table no longer has it, or init adopted it directly);
  - a peer the core can't name.
  A launchd job or a cron job whose `mopilot` init adopted is therefore refused this way.
- **The user allows each terminal session.** Passing that check is not enough. Any process of the user can read the
  token. An agent's shell can also leave MoPilot's process tree: a detached shell (`nohup sh -c '…' &`) is re-parented
  to init, launchd or a subreaper, so its ancestry no longer names the app. Every connection that isn't refused
  outright therefore waits for the user to answer MoPilot's own dialog, "Allow a command line to control MoPilot?".
  The dialog names the processes the connection came from, each by the file it runs (the full path wherever the name
  alone could mislead: a program in a folder you can write to is marked, Homebrew's own prefix and the system folders
  are not; control characters are taken out and a long path is cut in the middle), the folder the command runs in, what
  Allow gives and for how long, and that chats with Full access carry out its messages without asking. The buttons are
  Deny and "Allow for 15 minutes". It is attached to the app window, and one opens when none
  is. **Deny** is the default, and no answer within two minutes counts as Deny. MoPilot's own tools never answer this
  dialog, just as none can answer an approval card ([acceptance](acceptance.md) A11.3).
  - An allowance covers one terminal session for 15 minutes, or until the endpoint closes if that comes first. The
    session is the process that started `mopilot` (a terminal tab's shell, a script's shell), named by its pid and start
    time. Commands from that shell in that time are not asked about again.
  - A session that can't be named is asked about on every connection: its parent has no parent of its own (an orphan
    shell, or a subreaper such as `systemd --user`), or its start time can't be read. So is every connection on Windows.
  - A Deny is kept for its session until the endpoint closes. After a Deny or a withdrawn question, nobody is asked for
    30 seconds, doubling with each further one since the last Allow, up to 15 minutes. Only one question is up at a time.
    A connection from another session that arrives meanwhile is refused without asking, and its command line says that
    the question in MoPilot is not its own. So a process can't wear the user down with repeated questions.
  - When every client waiting on a question hangs up, including before the question appears, the question is withdrawn
    and its answer is not kept.
  - **Linux needs Wayland.** On an X11 desktop, or with the app under XWayland, any program of the user can press the
    dialog's buttons (`xdotool`). So nobody is asked there, and the command line is refused with a message saying why.
    Nobody is asked while the app quits, either.
  - **Limit:** during an allowance, anything that can type into that terminal session can use it. That includes tmux
    `send-keys`, a terminal's remote-control command, or a file the shell sources. Such a process can already run any
    command as you in that shell. Allow only a session you just used yourself.
  - **Limit: as strong as an approval card.** The dialog is protected the same way MoPilot's approval cards are:
    MoPilot's tools never act on its own windows. Nothing at the OS level stops a process that runs as you outside
    those tools from pressing a button. That includes Windows UI Automation, AT-SPI on a Linux desktop, or a macOS
    process with the Accessibility permission. Such a process can answer an approval card just as well. A refused
    command line in the quiet time is told how long is left and where the questions are logged, so you can see when
    another program asked.
  - With nobody at the screen, `mopilot` is refused (a cron or launchd job). Unattended triggers are planned as scoped
    keys.
- **Queued lines.** Lines a client sends before the welcome wait for these checks, and are dropped if the connection
  is refused.
- **Windows.** Node can't name a named pipe's client process, so the question could not say who asks. The command line
  is not offered there until the core names the client (`GetNamedPipeClientProcessId`): no row, no install, no pipe.
- **Cancel.** If the client disconnects, for example with Ctrl-C, its tool calls are aborted, as when an agent's harness
  quits.

## Audit

Each command, each refused connection and each answer to the dialog appends one line to `<userData>/cli/audit.jsonl` (`0600`), written in the background through the app's transcript writer, never on the main loop. A line records the
time, the command, the argument names (never their values), the chat for a tool command, the outcome code and the
duration. The file rolls over to `audit.jsonl.1` past 1 MiB. Tool commands also appear in the registry's operation log,
like any agent call. A log that can't be written never fails a command.

## Installing it on PATH

Settings → General → Command line tool → **Install command line tool** (`electron/cli/install.cjs`):

1. It copies the portable client (`host/bin/mopilot.mjs`, `host/src/appCli.mjs`, which use only Node built-ins) out of
   the app into `<userData>/cli/lib`. The packaged app can't act as Node itself, because its `RunAsNode` fuse is off.
   The command therefore needs Node.js 22 or later on the PATH, and the row says so when none is found.
2. It writes a launcher that sets `MOPILOT_CLI_ENDPOINT` to this install's endpoint file and runs the client under
   `node`:
   - **macOS and Linux:** `~/.local/bin/mopilot` (`0755`). If that folder is not on the login shell's PATH, the row
     tells the user to add it.
   - **Windows:** `%LOCALAPPDATA%\MoPilot\bin\mopilot.cmd`. Its folder is added to the user's own `Path` through
     PowerShell, with the folder passed in an environment variable rather than in the script text. Terminals opened
     before the change need a restart.
3. Neither launcher needs administrator rights. A `mopilot` that this app did not write, recognized by the launcher's
   marker line, is never replaced or removed, and neither is one that is a link. The launcher names its edition's endpoint
   file (stable, dogfood and a development build each have their own data folder), so a launcher another edition wrote is
   left alone too: Install says whose it is. Each file is written to a temporary name and renamed into place, and a failed
   install puts back what was there (or removes what it made). **Remove** deletes only this app's launcher, the copied
   client and the endpoint, and closes the socket.

Without the launcher, `node host/bin/mopilot.mjs …` in a checkout finds the endpoint in the app's data folder: the
`MOPILOT_USER_DATA` folder if set, otherwise `~/Library/Application Support/MoPilot Code`, `%APPDATA%\MoPilot Code` or
`$XDG_CONFIG_HOME/MoPilot Code`.

## Failure behavior

| Situation | Result |
| --- | --- |
| App not running, killed or quit, the command removed, or the flag off (no endpoint file, a file left by an app that has quit, nothing listening) | Exit 3, "MoPilot is not running, or its command line tool is not installed or was removed." |
| Wrong token, another user's or a stale copy | Exit 4, `unauthorized`; the refusal is audited |
| Run from a process MoPilot started (an agent's shell, the Terminal panel; macOS and Linux) | Exit 4, `unauthorized`; audited as `started by MoPilot` |
| A process that left MoPilot's tree, or any other the user didn't allow (Deny, or no answer in two minutes) | Exit 4, `unauthorized`; audited as `declined`, then `not allowed` |
| Another question is up, the quiet time after a Deny, an X11 desktop, or a quit | Exit 4, `unauthorized` with the reason; audited as `not asked` |
| A peer whose ancestry is only itself (gone, or adopted by init) | Exit 4, `unauthorized`; audited as `peer gone` |
| Main still starting (remote service or registry not ready) | Exit 1, `starting` |
| Unknown or MoMo chat for a tool command | Exit 1, `no_chat` |
| A chat with no segment yet | Exit 1, `no_chat` ("send it a message first") |
| The user declines the card | Exit 1 with the tool's own code (for example `denied`) |
| An argument a command does not take | Exit 2 in the client; `bad_args` if sent directly |
| `chat new` for an agent with no mode MoPilot can limit, or one that can't open | Exit 1, `permission_unknown` (or the agent's own error); the chat made for it is removed |
| `pr monitor --url` outside the folder's git remotes | Exit 1, `not_this_repo` ("Bind it in the app") |
| More than 32 connections waiting for their hello | The oldest silent one is told why and closed for the new one |
