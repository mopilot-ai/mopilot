# Antigravity

MoPilot connects to Antigravity over ACP through the shared ACP adapter, with Google's `agy` CLI (its `acp` command)
or, for people who already use it, Google's standalone ACP server. After admission succeeds, it offers chats, streamed replies, permissions, history, plugins, and MoPilot's browser and computer tools. Models and
other native capabilities come from the server's own responses; the CLI's model list is not substituted for them.

## Install and connect

The Antigravity desktop apps (`Antigravity.app`, `Antigravity IDE.app`) do not include the CLI MoPilot runs. When one
of them is found and `agy` is not, the install card says "Antigravity app found. MoPilot needs its command line tool."

1. In Settings → Harnesses → All harnesses, expand **Install another harness**, find **Antigravity** and click
   **Install**. That runs Google's [official installer](https://antigravity.google/docs/cli/install),
   `curl -fsSL https://antigravity.google/cli/install.sh | bash`, which downloads a checksum-verified `agy` into
   `~/.local/bin` and sets up your shell PATH. Under **Other ways to install**, the Homebrew cask
   (`brew install --cask antigravity-cli`) installs the same CLI. macOS and Linux only; Windows shows the docs link.
2. If sign-in is required, click **Log in with Google**: `agy` opens your browser at Google's sign-in and returns to
   it by a local redirect, so there is no code to paste; MoPilot shows "Finish signing in in your browser…" with
   **Cancel** until it ends, and says in one short line why when it fails (**Try again**; the agent's whole message is its tooltip). This is `agy`'s ACP
   `authenticate` method `oauth-personal`, on the install card, the welcome page and Antigravity's Settings row alike.
   **More** holds Gemini Enterprise (`oauth-business`), a Gemini API key (`gemini-api-key`, read from
   `GEMINI_API_KEY` in your shell environment; MoPilot has no key field yet) and **Sign in in a terminal**, which runs
   `agy acp --login` there (it prints a URL and asks you to paste the code back). A chat's **Sign in** button uses
   Google's browser sign-in too. Once signed in, the row says "Signed in" with the plan `agy` names in its authenticate
   answer ("Signed in · Starter") and offers **Switch account** alone; `agy` does not tell MoPilot the email. The terminal login is offered only for the `agy` CLI, never for the standalone server.
3. Select Antigravity in the chat harness picker after admission succeeds.

`agy` updates itself in the background; **Update** in Settings runs `agy update` for the script install and
`brew upgrade --cask antigravity-cli` for the cask. MoPilot starts `agy` as `agy acp` (1.5.18 or later), adding
`--disable-telemetry` from 1.5.20 on (verified with 1.5.20; an older or unreadable version is started without it, since an
`agy` quits on a flag it doesn't know), and never with the server's flags, which that command refuses. Older CLIs such
as 1.4.7 have no `acp` command: Settings then shows that Antigravity can't run until `agy` updates.

### The standalone ACP server

Google also distributes a standalone server through the
[ACP Registry](https://github.com/agentclientprotocol/registry/tree/main/antigravity-acp). MoPilot still runs it,
for installs that predate the CLI:

1. Open the registry's `agent.json`, choose the archive for your operating system and CPU, download it from
   `dl.google.com`, and verify its SHA-256 against the entry. Extract the complete archive into a permanent folder.
2. Keep `localharness_external` beside `agy_acp_server.par` (or the corresponding Windows executables). Both are
   required. On macOS and Linux, ensure both files are executable.
3. Click **Set location…** on Antigravity's card and select `agy_acp_server.par` (`agy_acp_server.exe` on Windows),
   or put the server on your login shell's PATH. MoPilot also recognizes the name `agy_acp_server`.
4. Re-check it. If sign-in is required, use the authentication method the server offers in Antigravity's settings
   page. Its settings are under `$GEMINI_HOME/antigravity-acp/settings.json` (default
   `~/.gemini/antigravity-acp/settings.json`), independently of the `agy` CLI's.

When both are installed, MoPilot runs the `agy` CLI (the newest copy). An `agy` too old for `acp` does not hide a
working server: the server is used instead. The server is never updated by installing or updating `agy`; replace its
complete archive and re-check to update it.

An initialization handshake or a sign-in request alone does not establish that the agent is ready. If Settings
reports that MoPilot cannot connect its computer and browser tools, retain that failure and use **Re-check** after
addressing it. The message does not establish that an update or another sign-in will help. An update is offered
separately only when MoPilot finds one.

Admission requires ACP v1, a session, and a successful connection to MoPilot's tool server. Missing files, an
unsupported protocol, a missing sign-in, or a failed tool connection keep the harness out of the picker and show
the reason in Settings. Google documents its ACP integration in the
[Zed setup guide](https://antigravity.google/docs/ide/extensions/zed).

## Scope

Each chat owns its own ACP process and tool channel. `agy`'s session modes (verified with 1.5.20) map to the composer's
permission rows: Plan is read-only (and MoPilot's plan mode), Default asks for approval, and Auto is Full access: `agy` then runs
commands, deletions and scripts without asking (verified with 1.5.20), so there is no Approve for me row. Accept edits keeps its own name and
approves edits. An unlisted mode asks. Antigravity names MoPilot's tools
`mcp_<server>_<tool>`; requests for the chat's own tools are allowed without a card, as on every harness. The
standalone server's startup syslog event is disabled, and `agy acp` starts with `--disable-telemetry` (from `agy`
1.5.20). Neither changes the Google account's data-sharing choices.

Sessions reopen through the agent's advertised history capabilities. ACP session IDs are not assumed to be `agy`
conversation IDs, so **Copy resume command** is not offered. The server does not have a verified MoMo isolation
contract, so it is available for coding chats only.
