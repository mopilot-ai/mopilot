# Chats that need you

Main keeps one list of the chats that need the person, for every harness and for chats on a machine
(`electron/session/attentionFeed.cjs`). The Dock icon shows its count, and so does the **Activity view** item in the sidebar's
MoPilot menu, which turns on the activity view (also its keyboard shortcut), whose Priority list shows these entries first; pressing one opens its chat (a chat only a machine
lists is taken in first), as a system notification's click does. **Mark all as read** clears finished and failed
entries; a waiting card stays until it is answered.

| Entry | Comes from | Clears when |
| --- | --- | --- |
| Approval or question | the chat's live session state, a terminal chat's waiting agent, or a machine's Host listing the chat as waiting | it is answered or withdrawn, on any device |
| Your turn | a step only the person finishes that a chat handed to them: a sign-in in a browser tab, in MoPilot or in their Chrome, or an open login sheet (`electron/session/needsYou.cjs`). It outlives the turn that handed it over | the step is done, the person replies or presses Stop, or the tab, the harness or the chat goes |
| Finished or failed | a turn or goal that ended while the chat was not being watched | the chat is watched, its unread mark is cleared, new work starts, it is dismissed, archived or deleted |

A chat has at most one entry; a waiting card outranks how an earlier turn ended.

**Watched** means a focused window shows the chat and the Mac has had input in the last 3 minutes. The same
rule decides whether a chat on screen gets a system notification (Settings › General › Notifications).

A snoozed chat (chat menu › Snooze, [project-sidebar.md](project-sidebar.md#snooze-limits-and-what-a-folded-project-hides)) is left out of the list, the Dock count and the notices of finished turns until it wakes: an approval, a question or a failure wakes it first, so those are listed and notified as usual.

Not listed: archived and deleted chats, MoMo's and bots' chats (their own pages show what waits), messages
arriving from another chat, and the finished turns of a linked session that still reports to its parent. A
machine whose chat list is not current contributes no waiting cards until it answers again.

Waiting cards are never saved: they are derived again from what is live. Finished and failed entries are kept
across a restart in the app's data folder (`attention.json`).

## Where an approval runs

An approval card for a command, a file change or a permission names where it runs under its command, as
`<computer> · <folder>`: this Mac or the chat's machine, and the folder the request names or else the chat's. The same
line is on the card a paired phone gets. A card that does not act in a folder (a question, a plan, an MCP tool) has none,
and a line that cannot be told is left out, never guessed (`shared/runsOn.mjs`). The server can switch it off with
`chat.approvalTarget`.

## An empty new-chat page

With no chat yet, the new-chat page says its next step under the composer: type a task, and, where a phone can be
paired, connect one. It is hidden while the chat list is still being read and on a temporary chat, and goes once the
first chat exists. The server can switch it off with `ui.emptyHints`.

## Quieting notifications

A chat, a project and a machine can each be muted from its own menu (`prefs.notifyMuted`, decided by
`shared/notifyMute.mjs`). A muted chat raises no banner, sound or push for finished and failed turns; approvals and
questions still notify unless Settings › General › "Also mute approvals and questions" is on. The unread mark and the
Activity view do not change. Main reads the preference when it decides a notification, so a mute holds for a turn that
runs already. A project is known by its saved ids and full folders, not its name. A deleted chat's mute goes with it. A terminal chat's or an unrecorded machine chat's notice carries its folder, for a project's mute. A held message
from another chat waits for approval, so it is heard through a mute.

"Needs you", "Finished" and "Failed" each take a sound: the system's default, none, one of the Mac's own, or a picked file
of at most 10 MB, copied into the app's data folder and removed when the setting changes; a missing file means the
default. On the Mac the banner itself plays the sound, so Focus keeps it quiet. A banner finds a sound only in the app or in
`~/Library/Sounds`, by its file's full name, so a copy of the chosen one is put there, the Mac's own sounds included, and
goes with the choice (macOS plays its default for one over 30 seconds). Elsewhere the app plays it, so Do Not Disturb does not
silence it.

"Prevent sleep" (Settings › General) holds one sleep blocker: with a paired phone (the default: plugged in, with the phone switch on),
while agents work (from the first running turn on this Mac until 30 seconds after the last; a turn waiting for an answer
does not count; a terminal agent counts while its screen keeps changing after a prompt), or always. The last two also hold on battery. The menu-bar item offers the same choice.
