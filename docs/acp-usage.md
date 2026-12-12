# Usage on basic-tier agents

What MoPilot shows of a basic-tier (ACP) agent's usage, which agents' plan limits it reads and how, and why the others
show none.

## Context and cost

Every basic agent that sends the Agent Client Protocol's
[`usage_update`](https://agentclientprotocol.com/rfds/session-usage) session notification feeds main's context snapshot
(`electron/context/contextService.cjs`):

- `used` and `size`: the composer's context ring, the context card and the side pane's **Context used** and
  **Context window**.
- `cost {amount, currency}` (optional): the context card's **Session cost** and the side pane's **Cost**, in the
  agent's own currency. An agent that sends no cost shows "Not reported", never a zero or an estimate.

## Plan limits

The ACP connection (`<agent> --acp` or its equivalent) carries no plan quota. MoPilot reads plan limits for the agents
below another way, in main (`electron/harness/planUsage/<id>.cjs`, found by the agent's id):

| Agent | Source | Windows |
| --- | --- | --- |
| Muse | `muse usage --json` (schemaVersion 1, Muse 1.4.13+), run only after `muse --help` lists `usage`: an older Muse takes an unknown subcommand as a prompt | 5-hour, weekly |
| Kimi Code | `GET <base>/usages` (default `https://api.kimi.com/coding/v1`) with the access token in `<KIMI_CODE_HOME or ~/.kimi-code, then KIMI_SHARE_DIR or ~/.kimi>/credentials/<token>.json`; `config.toml`'s managed provider and the `KIMI_CODE_*` variables pick the base URL and the token file as Kimi Code does | rolling limits (5-hour), weekly, monthly |
| Grok | `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits`, then `/billing`, with the session in `<GROK_HOME or ~/.grok>/auth.json` (the `https://auth.x.ai` issuer's first) and Grok's CLI headers | weekly credits, else the monthly budget |
| opencode | `GET https://opencode.ai/zen/go/v1/usage` with a Go key (opencode 2.x's SQLite `credential` table, 1.x's `auth.json`, then `OPENCODE_API_KEY`), else the active OpenCode Console sign-in from opencode.ai with its org (`x-opencode-org-id`) | an OpenCode Go plan's rolling 5-hour, weekly, monthly |
| Antigravity | `agy -p /usage --output-format json` (1.1.11+), run only after `agy --version` says so (an older version bills a model turn), with no self-update or sign-in | the `Gemini models` and `Claude and GPT models` groups' weekly and 5-hour (a window it names that MoPilot doesn't know is `· Limit`) |
| Cursor | `GET https://cursor.com/api/usage-summary` with the sign-in the Cursor app keeps in its state database, or cursor-agent's older `auth.json`; the request carries that token as the dashboard cookie | the plan's monthly included allowance |

Muse documents its command and Antigravity documents `/usage`. The Kimi, Grok, opencode and Cursor requests are what
each vendor's own CLI or app sends and are not in their public docs (the approach follows the MIT-licensed
[orca](https://github.com/stablyai/orca)); a vendor can change them, and a reader then says the read failed rather than
guess.

Every reader is read only:

- it uses the sign-in the agent keeps and never refreshes, rotates or writes it: an expired token is reported as such
  until the agent renews it on its next use;
- a credential goes only in the request's `Authorization` header, or Cursor's dashboard cookie, to the agent's own
  vendor (an OpenCode Console token only to opencode.ai), and never into a log, a result or an error;
- requests go through Electron's session, so the system proxy applies, and time out after 10 seconds; Muse's commands
  run in their own process group with no self-update or sign-in, killed whole after 2 or 6 seconds, and Antigravity's
  after 30 with a 20-second print deadline. On macOS, Antigravity's token file or keychain attributes are checked
  first; elsewhere the command's own signed-out answer is used.

Reads follow the schedule Codex and Claude Code share (`electron/identity/contract/usageRefresh.cjs`): every 5 minutes
for an agent used in the last 30 minutes, hourly otherwise, at once when a surface showing it opens, and a failing
agent backs off on its own. A failed read (a request that didn't answer, an Antigravity keychain that is locked now) keeps
the last good windows with their age. "Unavailable" (signed out, no plan such as opencode's free models, a Muse too old
for `usage`, an Antigravity older than 1.1.11, a Cursor sign-in kept only in the system keychain) shows its reason
instead of meters. An agent that signs out, is turned off, can't run or is removed leaves its figures behind: a sign-in
after it may be another account's. One being checked again (an update, a Re-check) keeps them.

A quota notice holds an agent at its limit until the reset it names, or until a successful reading started after it
says what is left. A turn that fails with limit words, or whose reply ends with the agent's own account notice line
(Antigravity's "⚠ Individual quota reached. … Resets in 2h30m0s."), passes the reset read from those words or that one
line to the service (`shared/acpStop.mjs` `limitResetAt`); a notice with no reset changes nothing. A model's own quota
("You have exhausted your quota on this model") is not the agent's: its other models still run.

Where it shows:

- the picker's row: what is left of the tightest window with its window name ("62% left (5h)", "38% left (Gemini
  models · weekly)"), as on the Codex and Claude Code rows; "Out (5h) · resets in …" at a limit. The model is checked
  in the flyout; the row names it only when MoPilot reads no usage;
- the agent's flyout: the same after its account line;
- the profile menu's **Harnesses** row of an agent that is ready: the same figure on the right (dropping any model-group
  prefix so the window name stays visible in the narrow slot), where Claude Code's and Codex's rows show theirs (Codex
  on MoPilot credits shows its balance there);
- the composer's usage ring and its popover, and the context card's **Usage limits**: the same row as Claude Code's and
  Codex's, headed "<agent> usage limits". Windows that meter only some of an agent's models (opencode's Go plan,
  Antigravity's groups; `partial` in the payload) show in the tooltip and popover but never colour the ring, name an
  alert or say to wait;
- the side pane's **Plan limits**: the chat's agent first, then Claude Code's and Codex's logins, then every other agent
  MoPilot can read. A row with nothing to meter says "Usage not available" (a Claude Code or Codex login
  with no reading says the same), with the reason when there is one, never a zero.
  Claude Code and Codex on a machine (`acp:host-claude:…`, `acp:host-codex:…`) are not basic agents here: their chats
  show plan limits as any login's. The composer ring of a chat on a machine shows the login there that the machine's
  agent runs on, as its Host reports it with that login (`usage` in `shared/host/logins.mjs`, from the Host's own
  Claude Code usage schedule, `host/src/claudeLoginUsage.mjs`, sent with each status); this Mac neither reads it again
  nor links it to its own Usage pane. A login with no windows says "Usage not reported by <machine>" (an older Host sends none); Codex on a machine reports none yet;
- Settings: the agent's row has its meters, its page a **Plan limits** row, and its account says whether MoPilot reads
  its plan limits.

The identity registry's instance for the agent carries its percent left, its limit and the reset
(`electron/identity/drivers/acp.cjs`), so Auto passes over an agent that is out or nearly out, and limit-continue can
resume a chat at the reset instead of only switching. A window with no reset counts there only from a reading that
succeeded (kept across failing reads, nothing would end it). opencode's Go windows are shown but never count there: a
Go plan meters only the models opencode runs through Go, not its other providers or free models. Antigravity's groups
are shown but never count there either: being out of the `Gemini models` allowance doesn't mean its Claude and GPT
models are out.

MoPilot does not scrape an agent's terminal screen. Antigravity's quota comes from its own print-mode `/usage` answer
(no model turn, no self-update), and Cursor's from the sign-in its app keeps with the dashboard request that app sends.
The token cursor-agent keeps only in the system keychain is not read: sign in with the Cursor app for its plan limits.

## Local usage

What an agent itself counted on this computer, terminal sessions included, shown under its plan limits as
"Last 30 days · 1.2M tokens · $3.10 reported" (`electron/harness/localUsage/<id>.cjs`, found by the agent's id):

| Agent | Source |
| --- | --- |
| opencode 2.x | `opencode stats --days 30 --json --standalone`, run only after `opencode --version` says 2.x; MoPilot opens none of its database, auth file or keys |

The probe runs a private opencode server for that one answer, which like any opencode run keeps its own database and
logs up to date. No reading waits for it: the line arrives when the count does. Tokens include cached ones. A cost shows only when the agent reports one. It follows the plan reads' schedule; a
failed count keeps the last figures and, after two hours, says how old they are. An agent that can't say, or counted
nothing, shows no line. It is never added to Estimated cost, which would count MoPilot's own turns twice.

## Vendor survey (2026-12-01)

From each vendor's own docs. "Interactive only" means a slash command or panel with no documented machine-readable
output; a command that also answers in print mode is not interactive only.

| Agent | Quota source the vendor documents | Read by MoPilot | Docs |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `account.getQuota` (`quotaSnapshots`: `entitlementRequests`, `usedRequests`, `remainingPercentage`, `resetDate`) | No: an RPC of the Copilot SDK runtime (`copilot-runtime`). Probed on Copilot CLI 1.0.117 (2026-11-29): `copilot --acp` answers `account.getQuota`, `account/getQuota` and `session.quota.get` with -32601 Method not found, as it does an unknown method, and its help lists no other server mode | [usage and billing](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing) |
| Gemini CLI | `/stats model`; headless JSON `stats` has token counts only | No | [quota and pricing](https://geminicli.com/docs/resources/quota-and-pricing) |
| Google Antigravity | `/usage`, `/credits`; `/usage` also answers in print mode as JSON (1.1.11+) | Yes: that answer (above), and a quota notice's reset | [usage](https://antigravity.google/docs/cli/commands/usage) |
| Kimi Code | `/usage` | Yes: the CLI's `/usages` request (above) | [slash commands](https://moonshotai.github.io/kimi-cli/en/reference/slash-commands.html) |
| Droid (Factory) | `/limits`, `/stats`; `droid analytics` JSON needs an org Owner or Manager role, field names undocumented | No | [CLI reference](https://docs.factory.ai/reference/cli-reference) |
| Qoder | `/usage` panel | No: interactive only | [usage](https://docs.qoder.com/cli/usage) |
| Devin CLI | `/usage`, `/session-stats` | No: interactive only | [commands](https://docs.devin.ai/cli/reference/commands) |
| Grok CLI | `/usage` | Yes: the CLI's billing request (above) | [modes and commands](https://docs.x.ai/build/modes-and-commands) |
| Autohand | `/usage` | No: interactive only | [slash commands](https://docs.autohand.ai/docs-md/working-with-autohand-code/slash-commands.md) |
| Kilo Code | `kilo profile --json` balance, fields undocumented | No | [CLI](https://kilo.ai/docs/cli) |
| Cline | enterprise `GET /api/v1/users/{id}/balance` with an admin API key | No: not the user's own sign-in | [API reference](https://docs.cline.bot/enterprise-solutions/api-reference) |
| opencode | per-session tokens or cost; an OpenCode Go plan's usage | Yes, for a Go plan (above); context and cost through `usage_update` | [opencode](https://opencode.ai/docs/cli/commands) |
| Muse | `muse usage --json` | Yes (above) | |
| Cursor (app and CLI) | the app's dashboard shows the plan's included usage; the CLI documents no quota command | Yes: the app's or cursor-agent's saved sign-in and the dashboard's usage-summary request (above) | [Cursor](https://cursor.com/docs/cli/reference/slash-commands) |
| Auggie, Goose, Qwen Code, CodeBuddy | per-session tokens or cost only | Context and cost through `usage_update` where sent | [Auggie](https://docs.augmentcode.com/cli/reference) |
| Mistral Vibe, Command Code, oh-my-pi, DeepSeek (dsh) | none in the CLI | No | [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli/commands-shortcuts) |
