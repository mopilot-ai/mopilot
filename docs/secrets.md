# Secrets

A person can give an agent a secret without it entering the conversation. A pasted API key (a known vendor prefix with a random-looking body, `shared/secretShape.mjs`) becomes a chip in the message box with **Keep as text**; the add menu has **Add a secret**; and every agent with MoPilot's tools can call `request_secret` (name, reason), which shows a card with a masked field. A new message of the person's declines a waiting card, a scheduled run leaves it waiting, and a declined name isn't asked for again in that turn. A saved name is asked about again before another call gets it (**Use saved**).

A message's secrets never write over each other: a name that holds another value (in either case) gets a number; the card's Save replaces what the name held. A pasted value of several lines, such as a private key, is kept whole (one line break at its end) and shows as dots and its number of lines. A value goes from the field to main (`secrets:save`, `secrets:answer`) and nowhere else from the window. It is kept encrypted (`userData/secrets/index.json`) and written to a 0600 file in the chat's folder under `userData/secrets/files`. The agent is told only the name and the path. The message shows the name as a chip; the line with the path is the agent's and is not shown (`givenSecrets`). A message taken back into the box (Edit, a queued one, a send that failed) has its secrets as chips again. The file goes 24 hours after its last use and when the chat is archived or deleted; **Settings > Privacy > Secrets** lists name, chat and last use, with Delete.

## Covered in output

If an agent prints a saved value, MoPilot draws, stores and sends the name and dots instead (`shared/secretRedact.cjs`), where each harness's messages arrive and wherever a transcript, a task's output or a turn's diff is read back.

- **Which values.** Only one that can be told from ordinary text (`canHide` in `shared/secretShape.mjs`): at least 8 characters, or 16 when it is letters of one case only (`postgres`) or digits only. Any other is kept in its file all the same and stands in output as it is; the dialog and the card say "Too short or common to hide in output."
- **Which forms.** The value itself, URL-encoded, JSON-escaped and shell-quoted, its base64 (whole, or broken into lines at 64 or 76 columns), and each line of a value of several lines but a key's `-----BEGIN` and `-----END` marks, each when it can be told from ordinary text too. Any other encoding, such as hex, passes. In an output cut at its start, what is left of a value cut in two goes too, from four characters on.
- **What an agent wrote, printed or changed** is covered: messages, reasoning, commands, output, the arguments and results of tools, the list of what runs in the background, errors, diffs, titles, and the note one writes about its chat for the next agent.
- **The person's own messages are never changed**, live or read back, so Edit, Retry and a fork send what they wrote. A value they typed and kept as text shows in their message. MoPilot can't tell the message a Codex agent gives its sub-agent from a person's: in that thread it passes too.
- **Fields the app works with pass as they are**: a chat's folder, a file's path, ids, kinds, branches, models. So do the lines of a diff that name a file. Inside a tool's arguments and results every field is the agent's, and is covered, but the file that a harness's own file tool (read, search, edit, write) names.

A label says what it stands for: `API_KEY ••••••` is the value, `API_KEY (JSON) ••••••` that form of it, `API_KEY (2) ••••••` the second value the name has held. A number is never given again (`userData/secrets/labels.json` keeps names and numbers, never values), so a label in a stored text never means another value. A label is never replaced inside: covering a text twice is covering it once. Where the text before a label would make its name another's, a dot stands between them.

## Written back

What MoPilot writes back gets the real value. Undo and Redo of a turn's changes turn the labels into values (`electron/app/secretPatch.cjs`), or refuse and change nothing when one in a line of the file can't be turned back: a secret deleted since, base64, or, after a restart, another chat's secret. A label beside a hunk's numbers is refused for nothing: git writes it into no file. A label is only words that any agent can write, so a value goes into a file only for a line that MoPilot itself showed with dots, or for a secret of the same chat. An answer to a card, a rule allowed for the session and a question's choice go back as the agent asked. Its tools that type, click or run, on a paired computer too, get what the agent wrote. Codex's settings (its config, MCP servers and accounts) are not redacted, because their pages write them back. A routine keeps the label, and its replay leaves that step to the agent.

## Handed to another agent

Whatever is made of a chat for another agent, another machine, a new chat, a child or a parent (a handoff, its summary and history file, a transcript or a search result a tool answers with, a chat mentioned in a message, a report, the reply a turn ends on as the chat or the command that asked gets it) leaves out the line that gave the secret and every path to a secret's file, also in the steps that read it. One function does it, before anything is cut short: `handedOver` in `shared/secretShape.mjs`. `tests/secretHandoffs.test.ts` lists what composes such a text. A turn's last reply is cleaned once, where the controller tells its end (`finishTurn` in `electron/session/userTurn.cjs`). Only `request_secret` tells an agent a path, in its own chat, and what an agent hands any other tool of MoPilot's (a message, a scheduled task, a bot's work) names none, but for the tools that type, click or run. The person hands a saved secret to the new agent, or to another chat, from **Add a secret**, which lists them by name. A fork made by the agent's own program copies the conversation, path included, and MoPilot says so.

## Limits

This does not reach the harness's own files on disk, a terminal panel, the view of a folder's uncommitted changes, a file you open, or a memory dump. A secret deleted or replaced is redacted until MoPilot quits.

A chat on another machine takes no secrets: a paste stays text and `request_secret` is not offered.

An agent that reads the file can send its contents to its model. MoPilot cannot prevent that.

A MoMo chat takes none either: its agent reads no files.

While the index can't be read, the files still go with their chat and
after 24 hours, and old printed values are not redacted. With the keychain locked nothing is saved until it opens. With
another key (a new Mac, a reset keychain) the old index can never be read again: the next secret puts it aside as
`index.json.unread-<time>` and starts a new one.
