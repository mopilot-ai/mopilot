# Native ACP harnesses

MoPilot hosts additional coding agents through the same main-owned ACP adapter. The static contract for each is
one JSON descriptor in `shared/harnesses/`. `scripts/harness-catalog.mjs` discovers and validates these files and
atomically generates the ignored catalog used by the app, server flags, install UI and version checks. Build,
test and typecheck preparation regenerate it, including pre-commit's isolated index checkout.

## Added integrations

- Auggie, Autohand, Cline, CodeBuddy and Qoder use their native `--acp` mode.
- Kilo, MiMo Code, oh-my-pi, Command Code, Devin, Hermes and Kiro use their native `acp` subcommand.
- Mistral Vibe ships the native `vibe-acp` executable. The interactive `vibe` executable is not mistaken for it.
- Droid uses `exec --output-format acp-daemon`; Grok uses `agent stdio`; TRAE uses `acp serve`.
- Muse uses `muse acp`, with `MUSE_EXPERIMENTAL_ACP=on` in that child only. The vendor marks this interface experimental.
- Prime Agent uses `--mode acp`. Version 0.10.0 is blocked because of its shared-setting behavior; versions without
  native load/resume are also unsupported. Its usage metrics are switched off at launch with `PRIME_AGENT_TELEMETRY=0`.
- Qoder CN has a separate executable/account identity and its own descriptor. OpenCode's `opencode2` installer
  alias uses the existing OpenCode identity, adapter and history.

These entries ship on once each has an admission record from a real install (`tests/conformance/results/admission/`):
an entry with none ships off. TRAE has a record but still ships off: it has no vendor mark yet, and it signs in only
with TRAE enterprise SSO or a personal access token. Shipping on does not bypass runtime admission. Missing executables,
sign-in failures, incompatible protocols, absent native recovery and a failed MoPilot tool handshake keep their own
visible states, so an entry whose current version cannot be admitted says why on its tile instead of opening a chat:
Kiro without native resume; Auggie, which ignores the MCP servers a client passes; Hermes, whose shared gateway daemon (not
the `hermes acp` process) starts MCP servers once it runs, so the tool handshake's process check refuses every chat
but the one that started it; Prime Agent, which
starts no MCP server at session/new. A harness whose session opens without a provider and then fails its turns
silently reads Signed out through its quirks' `setup` instead (MiMo Code until `mimo auth login` or `XIAOMI_API_KEY`;
Goose, whose missing `GOOSE_PROVIDER` arrives as a bare "Internal error"). A version is
listed as tested only when its record admitted it; a fake test or a documented entrypoint never adds one. A
development build can still opt into an entry that ships off with `MOPILOT_FLAGS=harness.acp.<id>.enabled=1`.

Every entry that ships on, or has a tested version, needs its vendor mark; the rest keep the named initial tile.

Kilo is an OpenCode fork and gets OpenCode's treatment: MoPilot adds `mopilot-ask` (asks before edits, commands
and web fetches) and `mopilot-full` (runs them without asking) to its own Kilo process through `KILO_CONFIG_CONTENT`,
never writing the user's settings, and a new Kilo chat starts in `mopilot-ask`. Kilo's own code and debug modes edit
and run its allowlist of commands without asking, so they are anchored at auto, not ask; its plan and ask modes are
read-only.

opencode also has its own server (`opencode serve`, `electron/harness/opencode`) that carries no chat. MoPilot starts it the first
time Settings or a model picker needs it, on 127.0.0.1 with a port opencode picks and a password made for that run (passed through
the environment only, never printed, stored or logged), and stops it after ten idle minutes or with the app. It lists the models of
the providers the user has connected, with each model's real context window, price and opencode's own free rule (provider
`opencode`, input price zero), which the pickers and the harness page use in place of a "Free" in a model's name; and it lists
the providers that can be connected from Settings with an API key or a browser sign-in, so no terminal is needed (the terminal
sign-in stays under "More"). A key is handed to opencode's own auth store and is not kept by MoPilot. Chats never run on this
server: each chat keeps its own `opencode acp` process, so MCP servers stay per chat. opencode 1.x answers `/provider` and
`/auth`; 2.x answers `/api/*`, and for 2.x only keys are connected here.

Unknown modes retain the existing ask permission anchor. Native plan/permission mappings are claimed only when
verified. Each chat holds its own process and tool channel unless session-scoped MCP isolation is proven. Model
catalog discovery uses the same process/account as the chat, does not authenticate interactively and never invents
a session default. Optional discovery failure does not block the session's own catalog.

With the flag `acp.proxy` (off by default), every ACP process (a chat's, a sign-in's and an admission check's) starts
with `127.0.0.1`, `localhost` and `::1` in `NO_PROXY`, as Codex does. Only ACP processes read the system proxy through
`scutil`; Codex and Claude Code get the loopback entries alone. On macOS, when its environment names no proxy
variable (not even an empty one), it also gets the system's HTTP and HTTPS proxy and bypass list, read from
`scutil --proxy` at each start; an address range in that list is also written as a CIDR block. A SOCKS-only or
automatic (PAC) configuration is not passed on, "exclude simple host names" has no `NO_PROXY` spelling, and Host
machines are unchanged (`electron/harness/acp/network.cjs`).

With the flag `acp.signInMethods` (off by default), `initialize` tells every agent that this client can run a terminal
sign-in (`auth.terminal`, and `_meta["terminal-auth"]`; never a chat kept apart), so an agent that waits to hear that
lists its terminal method. An `env_var` method asks for its variables in Settings → Other harnesses or on the welcome
page. Typed values are first tried in a process of their own with `authenticate` (an agent without that call is taken
at its word) and saved only when taken, so a refused, cancelled or failed try keeps what was there. They are kept
encrypted per harness under `userData/acp-keys`, never read back to a window, set over the shell's at every start of
that harness and followed by `authenticate` with the method. After a sign-in with another method over ACP the values
stay on disk but are neither set nor used. A sign-in made in a terminal leaves the key in use, so while one is in use
the harness's row says **A saved key is set · Remove**. A method may only name credential variables (upper case,
ending `_API_KEY`, `_KEY`, `_TOKEN` or `_SECRET`) and plain ones saying where the service is (`_BASE_URL`, `_PROJECT`,
`_REGION`): no path, proxy, certificate, loader or interpreter variable. The form names any other variable the method
requires. Saving or removing a key restarts the harness's processes, a working one after its turns. Host machines are
unchanged (`electron/harness/acp/envAuth.cjs`). A value in use, and one being tried, is replaced in that process's
stderr and error text before anything keeps it (`electron/harness/acp/redact.cjs`).

With the same flag, main decides what an advertised terminal sign-in (a `terminal-auth` command in a method's `_meta`,
or ACP's `terminal` method) may run: the harness's own resolved sign-in binary, or `node`/`python` on a script whose
real path is inside the harness's installed package (its folder under `node_modules`, its Python environment, or what
MoPilot installed for a registry agent). A shell, any other program or a script elsewhere is refused. The method's
environment is kept unless a name is not a plain variable name, or is `PATH`, `HOME`, `BROWSER`, `OPENSSL_CONF`,
`NODE_PATH`, `NODE_TLS_REJECT_UNAUTHORIZED`, `ZDOTDIR`, `BASH_ENV`, `ENV`, anything starting `LD_`, `DYLD_`, `GIT_`,
`ELECTRON_` or `PYTHON`, anything ending `OPT`, `OPTS` or `OPTIONS` (`NODE_OPTIONS`, `RUBYOPT`, `JAVA_TOOL_OPTIONS`),
a `*_PROXY`, `*CA_CERT*`, `*CA_BUNDLE` or `SSL_CERT_*` variable, which refuses it. The exact command and the variable
names are shown first and it starts on **Run**; a chat's **Sign in** opens the harness's page in Settings for it
(`electron/harness/acp/terminalSignIn.cjs`). With the flag off, an advertised terminal sign-in runs as declared.

## Deferred and excluded

OpenClaw's native ACP bridge rejects session-supplied MCP servers. Jcode currently ignores them and does not provide
the required host permission contract. Their current versions are deferred until upstream meets MoPilot's existing
tool-injection and permission requirements; no maintained fork or separate bridge is introduced here.

Aider, Amp, Pi, ZCode, Crush, Continue, OpenClaude, Codebuff, Freebuff, Ante and Rovo Dev are excluded from these
additions because a suitable native ACP entrypoint was not established. Community bridges and custom protocols
are outside this integration. Existing Codex, Claude Code and Antigravity integrations retain their own paths.

## Sources and borrowing

- [ACP Registry](https://github.com/agentclientprotocol/registry): vendor distributions and native launch arguments;
  its older external Autohand adapter is superseded by
  [Autohand's native interface](https://github.com/autohandai/code-cli/blob/main/docs/guides/ACP.md).
- [MiMo's native ACP implementation](https://github.com/XiaomiMiMo/MiMo-Code/tree/main/packages/cli/src/acp),
  [Command Code ACP](https://commandcode.ai/docs/acp), [Kiro ACP](https://kiro.dev/docs/acp/),
  [Hermes ACP](https://hermes-agent.nousresearch.com/docs/reference/cli-commands),
  [TRAE ACP](https://docs.trae.cn/cli_agent-client-protocol),
  [Muse native ACP](https://meta-models.github.io/muse-code-sdk/next/guides/editors-acp/).
- [Orca launch contracts at the inspected commit](https://github.com/stablyai/orca/blob/ccfe30a05f63516f837ff81c7c006088c744eeec/src/main/acp/acp-launch-specs.ts):
  executable aliases, separate model-discovery strategies, and native protocol differences. Grok extension
  envelopes and OMP structured command output are normalized at MoPilot's adapter boundary. Terminal keystroke
  injection, trust bypasses and UI emulation are not used. The upstream MIT notice is retained in the shipped
  third-party notices and `docs/licenses/orca-LICENSE.txt`.
- [OpenClaw ACP limitations](https://github.com/openclaw/openclaw/blob/main/docs/cli/acp.md),
  [Jcode ACP implementation](https://github.com/1jehuang/jcode/blob/main/src/cli/acp.rs),
  [Prime Agent continuation and shared-setting report](https://github.com/PrimeIntellect-ai/prime-agent/discussions/3624).

## Verification

Focused UT run production detection, admission, process launch, permission handling, transcript publication and
restart routing with fake external processes. Coverage and concrete run results belong in the PR. A release must
verify real native behavior in CI or an isolated VM before stable enablement: create a chat, choose supported
controls, send text and supported attachments, allow/deny a tool, use MoPilot tools, Stop, reopen after restart,
and repeat with independent chats in the same folder. Broad suites and app launches remain governed by AGENTS.md.

### What release verification means for each entry

Each release checks every entry with these four steps on a real install, in a `mopilot-*` VM or on a GitHub runner,
never on a developer's desktop. Steps 1 and 2 need no account and gate shipping on; steps 3 and 4 need the vendor's
account and gate the claims a release makes about the entry (its mapped modes and its tested journey):

1. **Install.** The descriptor's install method puts the listed executable on PATH. An entry with no method shows only
   its docs link, so its vendor's documented installer is what the release installs.
2. **Admission without sign-in.** The production probe (`probeInstalled` in `tests/conformance/lib/acp.mjs`) runs
   `initialize` within the 10 s handshake; the agent advertises `loadSession` or `sessionCapabilities.resume`
   (`requireResume`); `session/new` either fails as a sign-in or returns a session in which sage-mcp says hello.
   The record goes in `tests/conformance/results/admission/<id>.json`.
3. **Admission signed in, and the anchors.** With the account the vendor requires, `session/new` succeeds and
   sage-mcp says hello (the tool handshake). The session's modes are recorded. Until each mode id is mapped to
   `readOnly`, `ask`, `auto` or `full` in `acp.anchors` and its plan mode in `acp.plan`, every mode keeps the `ask`
   anchor and no plan mode is claimed. Model discovery is checked here as well: the catalog comes from
   `session/new` (`models`, or the `model` config option), or for Grok from `initialize` `_meta.modelState` or
   `x.ai/models/list`, and it is never invented.
4. **The chat journey** in the list above: one chat with a turn, an allowed and a denied tool, a MoPilot tool, Stop,
   reopening after a restart through native load or resume, and a second chat in the same folder.

| Entry | Install (descriptor) | Launch | Sign-in the release needs (as the agent advertises it) |
| --- | --- | --- | --- |
| Auggie | npm `@augmentcode/auggie` | `auggie --acp` | Augment Code account (it advertises no sign-in method) |
| Autohand | npm `autohand-cli` | `autohand --acp` | Autohand account |
| Cline | npm `cline` | `cline --acp` | Cline account, ClinePass or a ChatGPT subscription, signed in from `cline` |
| CodeBuddy | npm `@tencent-ai/codebuddy-code` | `codebuddy --acp` | iOA, Google/GitHub, WeChat or an enterprise domain, signed in from `codebuddy` |
| Command Code | none (vendor: npm `command-code`) | `command-code acp` | Command Code account: `cmd login` |
| Devin | none (vendor archive) | `devin acp` | Devin account, browser sign-in from `devin` (`/login`) |
| Droid | npm `droid` | `droid exec --output-format acp-daemon` | Factory account by device pairing, or `FACTORY_API_KEY` |
| Grok | npm `@xai-official/grok` | `grok agent stdio` | grok.com account, signed in from `grok` |
| Hermes Agent | none (vendor `install.sh`) | `hermes acp` | a model provider: `hermes --setup` (or `hermes model`) |
| Kilo Code | npm `@kilocode/cli` | `kilo acp` | Kilo account: `kilo auth login` |
| Kiro | none (vendor archive) | `kiro-cli acp` | Kiro account: `kiro-cli login`, or `KIRO_API_KEY` |
| MiMo Code | npm `@mimo-ai/cli` | `mimo acp` | MiMo account (it advertises its OpenCode base's `opencode auth login`) |
| Mistral Vibe | none (vendor archive of `vibe-acp`) | `vibe-acp` | Mistral AI Studio account (browser), or `MISTRAL_API_KEY` |
| Muse | none (vendor `install.sh`) | `muse acp` (`MUSE_EXPERIMENTAL_ACP=on`) | Meta developer account: `muse login` (device code) |
| oh-my-pi | none (vendor: `bun install -g @oh-my-pi/pi-coding-agent`; needs Bun 1.4.4 or later) | `omp acp` | a model provider set up in `omp` |
| Prime Agent | none (vendor `install.sh`) | `prime-agent --mode acp` | Prime Intellect account: `/login` in `prime-agent` |
| Qoder | npm `@qoder-ai/qodercli` | `qodercli --acp` | Qoder account, signed in from `qodercli` (`/login`) |
| Qoder CN | none (vendor: npm `@qodercn-ai/qoderclicn`) | `qoderclicn --acp` | qoder.com.cn account, signed in from `qoderclicn` (`/login`) |
| TRAE | none (vendor `install_v2.sh` from trae.cn) | `traecli acp serve` | TRAE account: `traecli login` |
