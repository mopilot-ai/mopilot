# Saved logins: names, pauses, pace, spend and usage history

What a user can say about a saved Claude Code or Codex login, and what the app keeps about its usage. The same for every
harness that lists logins; agents without saved logins show none of it.

- **Name and pause** (`shared/accountMeta.mjs`, `electron/identity/accountMeta.cjs`). Rename, Pause and Resume are in a
  row's menu in Accounts & billing. Both are kept in `account-meta.json` in the app's data folder, keyed by harness and
  login id, and main tells every window when they change (`accountMeta:changed`). A change that cannot be written is
  undone and refused, so a name never shows what the next start would lose; the rename field stays open with the typed
  words until main has saved them. A name shows wherever the login is named: `accountName`, `chatAccountLabel`, the
  registry's instance label, the notices main words, the sign-in banners, the routing chip and the Pay with row.
- **What a pause means.** A paused login keeps the chats on it and stays in use while it is. It is never picked by an
  automatic choice, and is picked only when nothing else is left: Codex's pool (`pickFor`, `candidates`, `planMain`,
  `servesNewChat`), Codex's stand-in for a removed login (`fallbackFor`, paused last, never none while a login is left),
  Claude Code's switch (`shared/switch.mjs` `usable`, `electron/identity/contract/switch.cjs`), the offer of another
  subscription (`limitInstances`), the fallback order (`FallbackMoves.candidates`), MoMo's default brain, and Global Auto
  (`shared/remainingCapacity.mjs` marks an agent whose only logins with usage left are paused; `autoHarness.unfit`
  leaves it out and `headroom.shortageOf` holds no session for it). What the user chooses stays chosen: Use, a chat's pin
  and a row in the fallback order. The account picker and the fallback order list a paused login with "Paused".
- **Removal.** A login's name, pause and readings go only once the login is really gone: Codex's `remove` and Claude
  Code's `forgotten` hook, in main. A failed removal and signing out of the CLI's own login keep them.
- **The account, not the slot.** The command line's own login is always `default`. `account-meta.json` keeps a digest of
  the account last seen there (`claim`), and another account takes neither its name, pause nor readings; signed out, unread
  and a Codex API key change nothing. A lapsed Claude Code login signed in again as a new record passes all three to it.
- **Pace** (`shared/usagePace.mjs`). Share used against the share of the window's time that has passed, from its name
  (5h, 2d, Weekly) and reset time. A thin tick marks the time passed on every window's bar; "Ahead of pace" shows only when
  the use is 10 points or more ahead. A window with no known length or reset shows neither.
- **Spend today** (`src/components/composer/SpendToday.tsx`, `spendToday` in `src/lib/costView.ts`). The composer's usage
  panel for an API-key login or an agent with no plan says what the request ledger priced for today, at list price, and says
  it is an estimate. Only requests paid with a key count, and those the ledger cannot place for an agent with no plan; chats
  on a plan, a gateway, MoPilot credits or a routed provider do not. With no request of the agent today there is no line.
  The line is read when the ring is hovered or focused and kept for a minute; the panel never grows once it is open.
- **Estimated cost** (Settings → Accounts & billing). A model with no list price can be given one by the person
  (`prefs.modelPrices`, `src/lib/modelPrices.ts`): it prices that model only, is applied when a page is read (so it
  counts for all history, in Estimated cost, the Request log and Spend today) and is marked "your price". By chat and By
  project (7 and 30 days) come from the raw ledger lines, so sessions run outside MoPilot are not in them; MoMo's and
  bots' chats are left out, and a Codex sub-agent counts for the chat that spawned it.
- **Usage history** (`shared/usageHistory.mjs`, `electron/identity/usageHistory.cjs`). Main keeps each reading of a plan
  window where it already receives it (Claude Code's `/usage` answers and what a turn reports, Codex's rate limits), at
  most once per login and window every 30 minutes, for 60 days, in `usage-history.json` beside `account-meta.json`, local only.
  Windows read it over IPC (`usageHistory:list`, `usageHistory:changed`), so two windows agree and readings go on while none
  is open. A removed login loses its readings. Accounts & billing has a closed "Usage history" disclosure per login, with a
  strip per window (daily peak, last 7 or 30 days, days named as in Estimated cost), and nothing at all until there are
  enough readings. Agents without saved logins (ACP and basic harnesses) keep no history yet.
- **On a paired phone.** A named login is called by its name there (the usage glance reads the registry's label); a pause
  is not shown on the phone.
