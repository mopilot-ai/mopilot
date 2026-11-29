# Usage on basic-tier agents

What MoPilot shows of a basic-tier (ACP) agent's usage, and why it shows no plan limits for any of them.

## What is shown

Every basic agent that sends the Agent Client Protocol's
[`usage_update`](https://agentclientprotocol.com/rfds/session-usage) session notification feeds main's context snapshot
(`electron/context/contextService.cjs`):

- `used` and `size`: the composer's context ring, the context card and the side pane's **Context used** and
  **Context window**.
- `cost {amount, currency}` (optional): the context card's **Session cost** and the side pane's **Cost**, in the
  agent's own currency. An agent that sends no cost shows "Not reported", never a zero or an estimate.

## What is not shown: plan limits

Codex and Claude Code meters show what each plan window has left and when it resets. No basic agent documents a way
for another program to read that over the connection MoPilot runs (`<agent> --acp` or its equivalent). Where an agent
shows its quota at all, it does so in its own interactive screen or on the vendor's web dashboard. So:

- the side pane's **Plan limits** says, for a chat on a basic agent, that the agent doesn't share its plan limits with
  MoPilot. Claude Code and Codex on a machine (`acp:host-claude:…`, `acp:host-codex:…`) are not basic agents here: their
  chats show plan limits as any login's;
- the agent's row in Settings says MoPilot can't see its plan limits.

MoPilot does not scrape an agent's terminal screen or call undocumented vendor endpoints to fill this in. A vendor
that documents a readable quota later gets a reader then, tested against its documented responses.

## Vendor survey (2026-11-29)

From each vendor's own docs. "Interactive only" means a slash command or panel with no documented machine-readable
output.

| Agent | Quota source the vendor documents | Readable by MoPilot | Docs |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `account.getQuota` (`quotaSnapshots`: `entitlementRequests`, `usedRequests`, `remainingPercentage`, `resetDate`) | No: an RPC of the Copilot SDK runtime (`copilot-runtime`), not documented on the `--acp` connection | [usage and billing](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing) |
| Gemini CLI | `/stats model`; headless JSON `stats` has token counts only | No | [quota and pricing](https://geminicli.com/docs/resources/quota-and-pricing) |
| Google Antigravity | `/usage`, `/credits` | No: interactive only | [usage](https://antigravity.google/docs/cli/commands/usage) |
| Kimi Code | `/usage` | No: interactive only | [slash commands](https://moonshotai.github.io/kimi-cli/en/reference/slash-commands.html) |
| Droid (Factory) | `/limits`, `/stats`; `droid analytics` JSON needs an org Owner or Manager role, field names undocumented | No | [CLI reference](https://docs.factory.ai/reference/cli-reference) |
| Qoder | `/usage` panel | No: interactive only | [usage](https://docs.qoder.com/cli/usage) |
| Devin CLI | `/usage`, `/session-stats` | No: interactive only | [commands](https://docs.devin.ai/cli/reference/commands) |
| Grok CLI | `/usage` | No: interactive only | [modes and commands](https://docs.x.ai/build/modes-and-commands) |
| Autohand | `/usage` | No: interactive only | [slash commands](https://docs.autohand.ai/docs-md/working-with-autohand-code/slash-commands.md) |
| Kilo Code | `kilo profile --json` balance, fields undocumented | No | [CLI](https://kilo.ai/docs/cli) |
| Cline | enterprise `GET /api/v1/users/{id}/balance` with an admin API key | No: not the user's own sign-in | [API reference](https://docs.cline.bot/enterprise-solutions/api-reference) |
| Auggie, opencode, Goose, Qwen Code, CodeBuddy | per-session tokens or cost only | Context and cost through `usage_update` where sent | [Auggie](https://docs.augmentcode.com/cli/reference), [opencode](https://opencode.ai/docs/cli/commands) |
| Cursor CLI, Mistral Vibe, Command Code, Muse, oh-my-pi, DeepSeek (dsh) | none in the CLI | No | [Cursor](https://cursor.com/docs/cli/reference/slash-commands), [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli/commands-shortcuts) |
