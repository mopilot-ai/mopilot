# Menu-bar status

MoPilot's menu-bar item also says what the chats and plans are doing. It adds
rows to the item; it does not change when the item exists (`electron/app/menu.cjs`). The server can switch the rows off
with the `app.menuStatus` flag.

| Section | Rows | A click |
|---|---|---|
| Needs you | chats waiting on an approval, a question or a Mac hand-off, on every harness | opens the chat |
| Running N | chats whose turn runs | Open Chat, or Stop |
| Plan usage | each signed-in account with a reader (Claude Code, Codex, ACP agents in `electron/harness/planUsage`): the share left in its tightest window and its reset; addresses are masked (d***@gmail.com) | opens Settings → Harnesses |

MoMo's chats are never listed.

## Answering from the menu

A waiting chat offers Allow Once and Deny only when its first card is a shell command that Lock Screen triage's rules
allow (`shared/lockScreenHold.mjs`, shared with phone notifications) and that `shared/quickAnswer.mjs` can show whole:
one line of printable characters, at most 80. The allowed commands read named files or the repository's state and run
none of the project's code (`shared/lockScreenCommands.mjs`), so tests and builds open the chat. A command that names a
file or a folder is judged against the chat's folder: the row is held until the folder is read, and Allow Once judges it
again at the click. A Codex command also shows the folder it runs in.

Everything else is held for the chat: tests, builds, payments, deletes, publishing, file edits, browser and computer actions, plans,
questions and standing grants, and any request that asks for more than the command: a stated reason to leave Codex's
sandbox, the network, wider permissions, a Claude Code safety check or blocked path, or any other input field (a sandbox
override, a folder, an environment) or named location from an ACP agent. Native opencode names a folder or a location on
its shell asks, so they always open the chat. The list is an allowlist, so a command nobody thought about is held.

An answer names the version of the card that was drawn; if the card changed or was answered elsewhere, nothing is sent
and the chat opens. Stop stops only the turn that was running when the row was drawn; a turn with no id offers none.

## Updating

The item redraws when a session's turn, approvals or questions change, and only if a row changed (a new chat, turn or
request behind the same words counts); streaming text changes nothing. Usage is asked for once a minute and after a
finished turn with the readers' background reason, so `electron/identity/contract/usageRefresh.cjs` decides whether
anything is actually read. Nothing is watched or read while there is no menu-bar item.

The same usage read (which phones and the Chrome panel share) always includes ACP agents that have a reader, flag on or
off, waiting at most 5 seconds for one; the flag gates only the menu-bar item.

## Every computer on the phone

With the usage ring's switch (`app.phoneUsageRing`) on, the phone's Settings → Usage lists this Mac and then each machine it runs chats on. The phone
asks the Mac per machine (`machines.usage`, offered only with that switch on and to an account with Host); the Mac asks that
machine's Host (`host.usage`, feature `planUsage`, `host/src/planUsage.mjs`) over its own paired connection. One slow,
offline or older machine never holds up the rest: it says "Checking…", "Offline" or asks for a Host update.

A Host reports its Claude Code logins, its Codex sign-in (not while Codex runs on a key or organization lease the app
lent) and its signed-in basic agents with a reader, in the same shape and with the same readers as the Mac. The phone
reaches machines only through the Mac: with the Mac offline the page shows nothing new.
