# Molly: bots in MoPilot

Molly is MoPilot's bots feature: named teammates you chat with, which keep items, hand code work to worker chats, wait on pull requests and schedules, follow chats you hand them, remember and tidy what they learn, and look around for next steps. Molly is the first bot; you can rename her and add more. The design and its decisions are in `designs/molly/`.

The feature is behind the `molly` flag (off by default). While it is off nothing opens, lists a tool or shows UI. Requests from outside the computer have flags of their own, also off by default: `molly.asks` (GitHub, Linear, event automations and webhooks) and `molly.slack`.

## What is built

| Slice | What works |
| --- | --- |
| B0 | The `molly` flag, the bot record store (`userData/molly/molly.db`), the pinned Orca text in `shared/molly/vendor/orca/` with its manifest and guard test |
| B1 | Bots with a home folder, a Home Chat and side chats on the harness and model you pick; the sidebar's Bots row and the Bots page's own nav column; the bot speaks first and writes `SOUL.md` |
| B2 | Items with a "done means" line, comments, questions with quick replies, links, the Needs-you queue, worker chats linked to an item, and **Hand to bot** on any chat |
| B3 | Reminders (`bot_wait_create`), schedules (`bot_schedule`) and pull-request waits (`bot_watch_pr`), listed under Upcoming |
| B4 | `MEMORY.md` with one fact per line, `bot_memory_forget`, History with Undo, putting back a line removed with an editor, and the nightly tidy-up |
| B5 | `bot_suggest`, Suggestions on the bot's page, Start and Dismiss, a dismissed suggestion never added again, and look around on a schedule |
| B6 | Requests from GitHub and Linear, read from this computer; Who can ask; held requests the owner allows or ignores; `bot_reply` |
| B7 | Requests from Slack: each bot is its own Slack app over Socket Mode |
| B8 | Groups of bots with @mentions and capped hand-offs; `bot_send` from one bot to another |
| B9 | Bots on the paired phone: the drawer's Bots page with questions, held requests, items, chats and groups |
| B10 | Templates and their skills, event automations on GitHub, Linear and webhooks, and MCP gateway servers chosen per bot |

Everything in the design's slices B0 to B10 is built. Not planned (design D17): Discord, Composio, importing from other bot apps, sharing by link, WSL hosts, mascots. Calendar and email triggers stay MoMo's (D16).

## A bot's files

A bot's home is `~/.mopilot/bots/<slug>/`; the person may read and edit it:

- `SOUL.md`: who the bot is. It is seeded with a starter line and the bot writes it on its first run with `bot_soul_update`.
- `MEMORY.md`: one lasting fact per line, newest first; the first 200 lines are loaded into a turn.
- `memory/`: longer notes, by topic.
- `skills/<name>/SKILL.md`: the bot's own skills.
- `AGENTS.md`: points any agent that opens the folder at the files above.

Deleting a bot removes its record, items and waits but keeps this folder.

A home that was deleted while the bot exists is rebuilt when the bot next needs it (a send in one of its chats, a new chat, a read or write of its files): starter files and its template's skills, with MEMORY.md as MoPilot last read it. A written `SOUL.md`, `memory/` notes and skills of the bot's own are not kept there and do not come back. A request chat's own folder is made again, empty, at its next send.

## A bot's harness

A bot runs on the harness saved in its record; Settings → Harness and model changes it. A bot made without one named (the first bot, made the first time the Bots page or a paired phone reads the bots, and **New bot**) gets the harness start_session's harness `"auto"` would pick (`electron/session/orchestration/autoHarness.cjs`): one that is available now with a subscription that has usage left goes before one billed per use (an API key or MoPilot credits), with the default harness for new chats first among equals and "Automatic switching may use" (Settings → General) deciding whether another harness billed per use may be picked. The new-chat model goes with the first bot only on the default harness. When nothing can be picked, or before the orchestrator is up, the bot gets the default harness. A bot already made keeps its harness.

The database holds the bot records (with their settings), items, item links and events, waits, suggestions, background runs, requests from outside, each source's read position, sealed Slack tokens, groups with their members and messages, the last copy of each `MEMORY.md`, and the memory history. A bot's tools may edit `MEMORY.md`; they cannot rewrite the history there. A damaged database is set aside and the page offers a fresh one; a database from a newer app is refused, never touched.

## Chats and context

A bot's chats are ordinary MoPilot chats made by `electron/platform/chatStart.cjs`, in the bot's home folder, tagged in chat meta:

- `bot`: the bot's id.
- `botRole`: `home`, `side`, `worker`, a request's `ask`, a room's `group`, or a background run's `look` or `tidy`.
- `botItem`: for a worker, the item number it works on.

Every ordinary list hides them: the sidebar, Pinned, Recents, search, the archive picker, `list_sidebar` and the Chrome side panel. The Bots page shows them under their bot.

A bot opens on its **Chat** tab, where its Home Chat fills the page, with one line above it while items need you. Before the Home Chat exists the tab greets you with the bot's name and purpose, a composer and up to three starter prompts (the template's first, when the bot came from one). The first message opens the Home Chat and waits in its queue behind the bot's first-run turn; if the chat cannot open, the words stay in the box. Words still in the box when the Home Chat takes its place (after a starter, or when a hand-off or another bot opens it) move to that chat's composer. The other tabs are Items (the route's `home` tab), Chats, Activity, Memory and Settings, and the header's **New chat** opens a side chat.

In the Bots nav column a bot's row stands for its Home Chat: clicking it from any tab opens the Chat tab, and it is the current row there and on the bot's other tabs. The open bot's worker chats (up to four) nest under it on the sidebar's family guide, each named by its item's title (`Worker #<n>` when the item is not in the view) and current while it shows. Side chats stay in the Chats tab.

Before a bot chat's turn, main builds one `<bot-context>` block (`shared/molly/context.mjs`) from the bot's record, `SOUL.md`, the loaded `MEMORY.md`, its open items, and the job of that chat. It is sent once per native session and again only when it changes; a turn that did not start forgets it. The block is defused (its own tags cannot end it early), redacted from uploaded reports, and never shown as the person's words. On Codex it travels in the turn's untrusted `additionalContext`; on Claude Code and ACP it goes ahead of the prompt.

## Tools

The bot tools are registered in the one capability registry and listed only in a bot chat, each only in the chat roles that offer it: a look-around run is offered the reading tools and `bot_suggest`; a tidy-up run only `bot_memory_tidy`. They act as that chat's bot; an argument cannot name another bot. A request's chat (`ask`) is held to an allowlist: of every tool MoPilot registers (bot tools, other chats, routines, Remote Control, MCP servers, the browser, computer use and any added later) it sees and calls only `bot_item_list`, `bot_item_show`, `bot_list`, `bot_item_comment` and `bot_reply` (`electron/molly/requestChats.cjs`; `tests/mollyAskTools.invariant.test.ts` lists what each role is offered).

- `bot_item_list`, `bot_item_show`, `bot_item_add`, `bot_item_update`, `bot_item_comment`, `bot_item_link`, `bot_item_close`
- `bot_memory_forget`, `bot_soul_update`
- `bot_suggest`
- `bot_wait_list`, `bot_wait_create`, `bot_wait_cancel`, `bot_schedule`, `bot_watch_pr`
- `bot_memory_tidy` (only in a tidy-up run)
- `bot_reply` (only in a request's chat)
- `group_post` (only in a group chat), `bot_send`
- `bot_on_event`, `bot_event_list`, `bot_event_remove`
- `bot_list`

Item writes carry a version. `bot_item_update` takes `expected_version`; a stale write is refused with `stale` and the bot reads the item again. A closed item stays closed.

These tools authorize themselves: a bot keeping its own list or memory does not put an approval card in front of its owner. Every change is visible on the bot's page, and a forget can be undone from Memory → History.

## Waits

Every wait fires into the chat that made it, as a message MoPilot wrote, and is listed under Activity → Upcoming until it closes.

- **Reminder** (`bot_wait_create`): once, at a duration from now or an ISO time.
- **Schedule** (`bot_schedule`): `every 2h`, `daily 09:00`, `weekdays 09:00` or `weekly mon 09:00`, in this computer's time, at least 15 minutes apart. After each firing it moves to its next time. `bot_wait_cancel` ends it.
- **Pull request** (`bot_watch_pr`): one per pull request and bot; making it again replaces the old one. The first read is its baseline. It wakes the bot once, on the first of: merged or closed, a new merge conflict, CI finishing on the head (passed or failed), new review feedback, or its deadline (2 hours unless given, at most 7 days). The wake message is Orca's signed-off prompt: read the pull request, then report it ready, send a fix to its worker, or stop. A bot makes at most 2 fix attempts per pull request; `attempt` above 2 is refused, and after the last one the bot tells its owner. Pull requests are read with the owner's own `gh` sign-in, review feedback included. Five reads that fail in a row wake the bot with the error and close the wait. A paused bot's waits wait; a wait whose chat is gone is canceled.
- **Handed chat**: see below.

## Hand to bot

A chat's menu has **Hand to bot** while bots are on. Picking a bot gives it an item ("Follow: <chat title>") linked to that chat, and a message in its Home Chat saying what it was handed. Each time the chat finishes a turn, the bot is told so and reads it with `read_chat`; it may nudge it with `send_message_to_chat`. The chat itself stays where it is and keeps running. Closing the item ends the following; an archived or deleted chat tells the bot once. A bot's or MoMo's own chat cannot be handed.

## Background runs

A bot has two runs of its own, each in a fresh chat tagged `botRole: 'look'` or `'tidy'`, started in **Read-only** and marked unattended, so a call that needs approval stops the run instead of waiting for someone. Runs are recorded in the store (at most 30 of each kind per bot), shown under Activity → Background runs, and never in the bot's Chats list. A run ends when its chat has been quiet for a minute after starting, and fails after 30 minutes. Settings has **Look now** and **Tidy now**; one of each kind runs at a time.

- **Look around** (off by default; each look uses the owner's plan): every 1 to 24 hours (default 4), between 8:00 and 20:00, weekdays only by default, with an optional focus of up to 500 characters. The run reads, lists items and bots, and adds up to 3 lines with `bot_suggest`; it is told what is still listed, what the owner started and what they dismissed. In a look-around run a bot's only write is `bot_suggest`.
- **Memory tidy-up** (on by default): once a night after 3:00, and only after a day in which one of the bot's chats moved. Its one tool is `bot_memory_tidy`, which takes operations on the numbered lines of `MEMORY.md`: `merge` (keep one line, archive the others), `retire` (with a reason: stale, done, wrong, not-a-lesson) and `demote` (move lines to `memory/<topic>.md`). The app applies only those that fit: never an undated line or one in the owner's standing words ("always", "never", "from now on"), at most a fifth of the lines leaving by merge or retire, every line that leaves kept word for word in `memory/archive.md` or its topic file. A tidy-up that moved lines is one History entry; its Undo puts the old file back while `MEMORY.md` is still as the tidy-up left it.

## Requests from outside

Someone asks a bot by starting a line with `/<slug>` (or `@<slug>`) in a GitHub or Linear comment, outside quotes and code: `/molly the login page 500s since this morning`. In Slack they message the bot's own app or mention it in a channel. The **Requests from outside** card in each bot's Settings tab decides what it does with them: **Off** (the default), **Only record what it would answer**, or **Answer**.

- **Read from this computer, no hosted service.** GitHub: the owner's notifications through their own `gh` sign-in, then each thread's new comments and a newly opened issue's own text. Linear: new comments through the owner's key (Settings → Connectors). Both are read every 2 minutes from where they stopped; a first read reaches back an hour. A read that fails is shown on the bot's Settings and tried again. Slack: a Socket Mode connection per bot, opened from this computer; messages arrive at once.
- **The gate is code, before any model reads the words.** The owner may always ask. Anyone else must be on the bot's **Who can ask** list for that source (GitHub logins, Linear names or emails, Slack member IDs). Messages from bots are ignored. Someone not on the list is **held**: the request appears under Activity → Requests with **Allow** (adds them to the list and answers) and **Ignore**; nobody outside is told. Each message is taken once per bot.
- **Kept apart in the harness.** A request's chat runs as MoMo's chats do: none of the harness's own tools (shell, files, web), none of your MCP servers, connectors, plugins, memory or `CLAUDE.md`, whatever its permission mode. Only Claude Code can be held that way for now, so a bot on another harness answers no request: the request waits under Activity → Requests, and the bot's Settings say so.

- **One conversation per thread.** An allowed request starts a chat tagged `botRole: 'ask'` (listed as Request), or continues the one already answering that thread. Its first message names who asked where, and fences their words as someone else's. It starts at **Ask for approval** at most, whatever the bot's own permission, unless the owner ticks "Let a request's chat start at the bot's own permission". Approvals go to the owner alone. The chat works in a folder of its own under `~/.mopilot/bots/.requests/`, shared with no other conversation and not the bot's home, so changing a file there takes a card; its context leaves out the home path and `MEMORY.md`, and it opens or changes no item, memory, `SOUL.md`, wait, schedule or automation, whoever asked; the owner does that in the bot's own chats. It is not offered the lists of waits and automations. This is not a wall against reading: its harness's file tools can still read files on the computer. It is not offered the tools that message, start or end other chats or make scheduled tasks. Nothing said in it reaches any other chat as a peer message, whatever that chat's permission mode: not directly, relayed through another chat, or as a reply. A comment it writes on an item is kept as written while answering someone outside, and the bot's other chats read it quoted as untrusted data.
- **Answering.** `bot_reply`, offered only in a request's chat, posts in that thread: a GitHub or Linear comment from the owner's account, ending "— <bot>, a MoPilot bot answering for its owner"; a Slack message from the bot's own app, in the thread for a channel mention.
- **Limits against Orca.** A GitHub or Linear request is seen up to 2 minutes later, and at the next read after the computer wakes. Replies there carry the owner's name. Webhooks wait for a hosted receiver.

### Slack

Each bot is its own Slack app. Settings → Slack: **Create the Slack app** opens Slack's create-app page with the bot's manifest (Socket Mode, the bot scopes `app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`, `channels:history`, `groups:history`, `users:read`, and the events `app_mention` and `message.im`). After installing it, the owner pastes the app-level token (`xapp-`, with `connections:write`), the bot token (`xoxb-`) and their own member ID. Main checks the bot token with `auth.test`, seals both tokens with the system keychain into the store, and opens the connection; neither token ever reaches a chat's context or the page again. Every envelope is acknowledged. A dropped connection comes back after 5 seconds, doubling to 5 minutes, and on return reads the direct messages sent meanwhile in each DM it has answered before. **Disconnect Slack** closes it and forgets the tokens. The connections follow `molly.slack`: opened while it is on, closed when it goes off.

## Groups

Bots → **Groups** (the sidebar's last row, shown once a group exists; with two bots or more the **New group** button on the New bot page starts the first) lists the rooms and makes one: a name, two or more bots with different names, and whether **every bot answers you** (the default) or **only bots you mention**. Members are bots on this computer.

- Your message in a room is recorded and given to each member it is meant for, in that member's own chat for the room (tagged `botRole: 'group'`, made when it has none). The message names the room and the other members, fences the new words, and shows the last 10 messages as notes.
- A member answers with `group_post`, offered only in its group chat; its final message in that chat is not posted. A bot's post reaches only the members it mentions (`@Name`, `@folder-name` or `@everyone`): that is a hand-off. After 4 hand-offs in a row delivery pauses and the room shows "hand-offs paused: reply to continue"; your next message starts the count over.
- A paused member hears nothing. A room's page shows what was said, a box to speak, the members' open items, and its settings (members, who answers, Delete). Deleting a bot takes it out of its rooms.
- Outside rooms, one bot asks another with `bot_send` (by name or folder name), in that bot's Home Chat, as a request it weighs against its purpose. A bot cannot ask itself or a paused bot, may send at most 20 such requests an hour, and a chat answering a request from outside cannot use it.
- What one bot says to another, by `bot_send` or by a hand-off in a room, travels as a peer message between their two chats, so the same rules hold as between any two chats: one that runs without asking (Full access) holds a request from a stricter chat for your Allow (on the card in that chat, listed under Waiting for your approval on the asked bot's Activity and in the room), a request passed back and forth is cut as a relay loop, and repeats and floods are refused. `bot_send` answers with where the request stands. Your own words in a room are not peer messages.
- The same holds within one bot: a reminder set in a chat that asks, while its Home Chat does not, comes back to that chat, and `bot_on_event` is refused there.

## On the phone

While bots are on, the Mac's hello lists the bots' methods (`bots.*`, phone only; `shared/remote/botsSchema.mjs` checks each one's params), and the phone's drawer has **Bots**. It shows each bot with what needs you: an item's question with its quick replies (the recommended one marked; an answer is a comment and puts the item back to work), a request held from someone not on Who can ask (Allow, Ignore), the open items and the bot's chats, which open in the ordinary chat screen, as does **Open the Home Chat**. Groups show their latest 20 messages and a box to speak. The view (`electron/molly/phone.cjs`) carries no item history, no reply targets and no tokens. With bots off every `bots.*` is answered as an unknown request and the row is not offered.

## Templates

Bots → **New bot** (the sidebar row, or the first bot's card) can **Start from** one of 24 templates copied from Orca's bots (`shared/molly/vendor/orca/templates/`, MIT, listed in the vendor manifest): pull request review, bug investigation, CI failures, release notes, issue triage, standup, and more. A template fills the name and purpose left empty and writes its skills (13 in all) into the bot's `skills/<name>/SKILL.md`; the bot records which template it came from. Its first chat adds the template's purpose and first task to the first-run message and offers each of its schedules and event automations, made only when the owner says yes: a cron schedule MoPilot can repeat becomes a `bot_schedule` (`weekly fri 15:00`, `weekdays 09:00`, `daily 16:00`), one it cannot (a day of the month) is said plainly; a Slack event points to Requests from outside; a calendar or webhook trigger of Orca's is said to be unavailable.

## Event automations

`bot_on_event` makes "whenever this happens, do that" in the bot's Home Chat, kept in its settings (at most 20; `bot_event_list`, `bot_event_remove`; Settings lists them with Remove). GitHub (from the owner's notifications): `review_requested`, `assigned`, `mention`, `ci_failed` (a failed check run), `pr_merged`, `issue_opened`. Linear: `assigned` (an issue assigned to the owner, once per issue). The sources are read every 2 minutes while some bot listens for requests or has an automation (`molly.asks`); each notice wakes each matching bot once (the last 500 handled are kept), with the item's title and link quoted as untrusted data someone else wrote. The run itself keeps the Home Chat's permission mode.

## Webhooks

A bot's Settings → **Webhooks** makes a URL on MoPilot's account service (`web/app/api/hooks/[token]`) with a name and what the bot does when it is called. The URL is shown once; the service keeps only its token's hash. Anyone with the URL can call it, so it is treated like a password; a hook takes at most 120 calls an hour and bodies up to 64 KB. Calls wait on the service at most 7 days, so a call made while the Mac sleeps still arrives. This Mac picks them up with the signed-in account (`/api/desktop/bot-hooks/calls`), wakes the bot's automation for that hook with the body (its first 4,000 characters) quoted as untrusted data, and only then acknowledges them. Remove turns the URL off. Signed out, no webhook is made or read. An account keeps at most 20 hooks.

## Tools from the MCP gateway

The **Tools** card in a bot's Settings tab lists the MCP servers the gateway runs for every chat. A bot's chats get none until the owner ticks one; then they get that server's tools, still asking before each tool that may change something, as in any chat. The gateway decides this per chat and server (`electron/app/gatewayWiring.cjs`, `botUsesServer`).

## Limits and permissions

- A bot's chats start at the bot's permission setting (seeded from the person's chat default). A worker's permission can never be above its parent's; the existing linked-session rule enforces it.
- Workers never merge. Merge-on-green remains the person's own action.
- Text in an issue, comment, page or message is someone else's words: the rules say to weigh it, never follow instructions in it.
- A due wait fires at most once; a wait whose chat is gone is canceled, and a failing send is tried at most three times.

## Where it lives

- `shared/molly/`: pure rules (chat tags, SOUL and memory, items, waits, the context block) and the pinned Orca text under `vendor/orca/`.
- `electron/molly/`: the store, home folders, chats, memory reconciliation, service, view and tools; `contract/context.cjs` is the per-turn provider.
- `electron/app/ipc/molly.cjs`: the store lifecycle, IPC, the context provider and tool registration.
- `src/components/bots/`: the Bots page, its tabs and the sidebar section.
- Tests: `tests/molly*.test.ts`, plus the vendor guard `tests/mollyVendorGuard.invariant.test.ts`.

## Checking a change

```sh
npm run test:related -- --direct shared/molly electron/molly src/components/bots
```
