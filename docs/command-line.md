# The `mopilot` command line

`mopilot` lets scripts, terminals and agents outside MoPilot drive the running desktop app. You can list, start, message,
stop, archive and open chats, list a chat's linked sessions, look after worktrees, run and read Terminal-panel commands,
and read or bind a chat's PR monitor. It is the outside counterpart of the tools agents use inside a chat, and it is the
base for later webhook and event triggers.

It is behind the `cli.enabled` flag (off by default, [feature flags](feature-flags.md)). While the flag is off, nothing
listens and Settings shows no Command line tool row.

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
prints one `id<TAB>state<TAB>title` row per chat. Text prints as text. Anything else prints as indented JSON.
`--timeout <seconds>` gives up waiting after that long (`0`: no limit). By default the command waits as long as the
app does, for example while a card waits for the user; `chat send --wait` alone gives up after 30 minutes.

Commands that run for a chat (`session`, `worktree`, `terminal`, `pr`) take `--chat <id>`, or read `MOPILOT_CHAT` when
`--chat` is left out. `mopilot chat list` shows the ids.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | The command ran and failed (its code and message say why), or no answer came within `--timeout` |
| 2 | Usage: an unknown command or option, or a missing argument |
| 3 | MoPilot is not running, or its command line is off |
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

- **Endpoint.** While the flag is on, main listens on a Unix socket `s.sock` in a fresh `mpcli-*` folder under the
  temporary directory. The folder is `0700` and the socket is `0600` (`electron/platform/privateSocket.cjs`), so another
  user can't connect to it. On Windows main listens on a named pipe `\\.\pipe\mopilot-cli-<32 random hex>`. Windows'
  default pipe security gives other users read access at most, so they can't send a hello.
- **Discovery.** `<userData>/cli/endpoint.json` holds `{version, address, token, pid}`. The file is `0600`, in a `0700`
  `cli` folder. Main writes it atomically when it listens and removes it when it stops, but only if this run wrote it.
- **Token.** `<userData>/cli/token` holds 32 random bytes in hex. They are made once per install and reused on every
  launch.
- **Handshake.** A client's first line is `{"type":"hello","token":…,"version":1}`. The server compares the token in
  constant time. A wrong token, any other first line, a line that isn't JSON, a line over 1 MiB, or no hello within five
  seconds is refused with `unauthorized`, audited and closed. A client speaking another protocol version is refused with
  `version`. After `welcome`, each line `{"id","command","args"}` gets one answer, `{"id","ok","result"|"error"}`.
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
  The dialog names the processes the connection came from. It is attached to the app window, and one opens when none
  is. **Deny** is the default, and no answer within two minutes counts as Deny. No agent can answer this dialog through MoPilot's tools, just as
  none can answer an approval card ([acceptance](acceptance.md) A11.3).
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
- **Windows limit.** Node can't name a named pipe's client process, so on Windows nothing is refused outright and
  every connection asks the user. Naming the client (`GetNamedPipeClientProcessId` in the core) would let a terminal
  session be allowed once there too.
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
   marker line, is never replaced or removed. **Remove** deletes only this app's launcher, the copied client and, on
   Windows, the `Path` entry.

Without the launcher, `node host/bin/mopilot.mjs …` in a checkout finds the endpoint in the app's data folder: the
`MOPILOT_USER_DATA` folder if set, otherwise `~/Library/Application Support/MoPilot Code`, `%APPDATA%\MoPilot Code` or
`$XDG_CONFIG_HOME/MoPilot Code`.

## Failure behavior

| Situation | Result |
| --- | --- |
| App not running, or the flag off (no endpoint file, a file left by an app that has quit, nothing listening) | Exit 3, "MoPilot is not running, or its command line is off." |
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
