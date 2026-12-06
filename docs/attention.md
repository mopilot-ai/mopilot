# Chats that need you

Main keeps one list of the chats that need the person, for every harness and for chats on a machine
(`electron/session/attentionFeed.cjs`). The Dock icon shows its count, and so does the **Activity view** item in the sidebar's
MoPilot menu, which turns on the activity view (also its keyboard shortcut), whose Priority list shows these entries first; pressing one opens its chat (a chat only a machine
lists is taken in first), as a system notification's click does. **Mark all as read** clears finished and failed
entries; a waiting card stays until it is answered.

| Entry | Comes from | Clears when |
| --- | --- | --- |
| Approval or question | the chat's live session state, a terminal chat's waiting agent, or a machine's Host listing the chat as waiting | it is answered or withdrawn, on any device |
| Finished or failed | a turn or goal that ended while the chat was not being watched | the chat is watched, its unread mark is cleared, new work starts, it is dismissed, archived or deleted |

A chat has at most one entry; a waiting card outranks how an earlier turn ended.

**Watched** means a focused window shows the chat and the Mac has had input in the last 3 minutes. The same
rule decides whether a chat on screen gets a system notification (Settings › General › Notifications).

Not listed: archived and deleted chats, MoMo's and bots' chats (their own pages show what waits), messages
arriving from another chat, and the finished turns of a linked session that still reports to its parent. A
machine whose chat list is not current contributes no waiting cards until it answers again.

Waiting cards are never saved: they are derived again from what is live. Finished and failed entries are kept
across a restart in the app's data folder (`attention.json`).
