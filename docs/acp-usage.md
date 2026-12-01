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

Muse documents its command. The Kimi, Grok and opencode requests are what each vendor's own CLI sends and are not in
their public docs (the approach follows the MIT-licensed [orca](https://github.com/stablyai/orca)); a vendor can change
them, and a reader then says the read failed rather than guess.

Every reader is read only:

- it uses the sign-in the agent keeps and never refreshes, rotates or writes it: an expired token is a failed read
  until the agent renews it on its next use;
- a credential goes only in the request's `Authorization` header to the agent's own vendor (an OpenCode Console token
  only to opencode.ai), and never into a log, a result or an error;
- requests go through Electron's session, so the system proxy applies, and time out after 10 seconds; Muse's commands
  run in their own process group with no self-update or sign-in, killed whole after 2 or 6 seconds.

Reads follow the schedule Codex and Claude Code share (`electron/identity/contract/usageRefresh.cjs`): every 5 minutes
for an agent used in the last 30 minutes, hourly otherwise, at once when a surface showing it opens, and a failing
agent backs off on its own. A failed read keeps the last good windows with their age. "Unavailable" (signed out, no
plan such as opencode's free models, a Muse too old for `usage`) shows its reason instead of meters. An agent that
signs out, is turned off, can't run or is removed leaves its figures behind: a sign-in after it may be another
account's. One being checked again (an update, a Re-check) keeps them.

A quota notice holds an agent at its limit until the reset it names, or until a successful reading started after it
says what is left. A turn that fails with limit words, or whose reply ends with the agent's own account notice line
(Antigravity's "⚠ Individual quota reached. … Resets in 2h30m0s."), passes the reset read from those words or that one
line to the service (`shared/acpStop.mjs` `limitResetAt`); a notice with no reset changes nothing. A model's own quota
("You have exhausted your quota on this model") is not the agent's: its other models still run.

Where it shows:

- the picker's row: what is left of the tightest window, then the model ("62% left · Kimi K3"); "Out · resets in …" at
  a limit;
- the agent's flyout: the same after its account line;
- the side pane's **Plan limits** for a chat on it: its meters, or why there are none. An agent with no reader still
  says it doesn't share its plan limits with MoPilot. Claude Code and Codex on a machine (`acp:host-claude:…`,
  `acp:host-codex:…`) are not basic agents here: their chats show plan limits as any login's;
- Settings: the agent's row has its meters, its page a **Plan limits** row, and its account says whether MoPilot reads
  its plan limits.

The identity registry's instance for the agent carries its percent left, its limit and the reset
(`electron/identity/drivers/acp.cjs`), so Auto passes over an agent that is out or nearly out, and limit-continue can
resume a chat at the reset instead of only switching. A window with no reset counts there only from a reading that
succeeded (kept across failing reads, nothing would end it). opencode's Go windows are shown but never count there: a
Go plan meters only the models opencode runs through Go, not its other providers or free models.

MoPilot does not scrape an agent's terminal screen. Cursor is not read: its usage needs the cursor.com dashboard's
browser session cookie.

## Vendor survey (2026-11-29)

From each vendor's own docs. "Interactive only" means a slash command or panel with no documented machine-readable
output.

| Agent | Quota source the vendor documents | Read by MoPilot | Docs |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `account.getQuota` (`quotaSnapshots`: `entitlementRequests`, `usedRequests`, `remainingPercentage`, `resetDate`) | No: an RPC of the Copilot SDK runtime (`copilot-runtime`). Probed on Copilot CLI 1.0.117 (2026-11-29): `copilot --acp` answers `account.getQuota`, `account/getQuota` and `session.quota.get` with -32601 Method not found, as it does an unknown method, and its help lists no other server mode | [usage and billing](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing) |
| Gemini CLI | `/stats model`; headless JSON `stats` has token counts only | No | [quota and pricing](https://geminicli.com/docs/resources/quota-and-pricing) |
| Google Antigravity | `/usage`, `/credits` | Only a quota notice's reset | [usage](https://antigravity.google/docs/cli/commands/usage) |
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
| Auggie, Goose, Qwen Code, CodeBuddy | per-session tokens or cost only | Context and cost through `usage_update` where sent | [Auggie](https://docs.augmentcode.com/cli/reference) |
| Cursor CLI, Mistral Vibe, Command Code, oh-my-pi, DeepSeek (dsh) | none in the CLI | No | [Cursor](https://cursor.com/docs/cli/reference/slash-commands), [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli/commands-shortcuts) |
