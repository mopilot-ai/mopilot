# UI copy

Cards, notices and settings rows read like Claude Desktop's and the Codex app's: short and plain.

- A card asks one question ("Allow Claude Code to use example.com in your Chrome?"). Add at most one short line,
  and only when it changes the decision: a risky site's class, an action that can't be undone.
- A notice says what happened and the next step in one line. Buttons carry the actions; the text doesn't repeat them.
- Detail that rarely matters (where a saved grant lives, what each access level covers) goes in a tooltip.
- No reassurance paragraphs ("still asks before…", "your data stays…"). Drop what the buttons or the UI already say.

## A bot's Settings

One short line per row, in this order, saved at once with no Save button:

- Name, Purpose: no line (a name or purpose is saved when the field is left or Enter is pressed).
- Agent: "Its chats run on this agent." After a change: "Its Home Chat moves at its next message." or, when it cannot,
  "Its Home Chat stays on its agent: <why>".
- Model: no line. Permission: "Where its chats start."
- Look around: "Suggests next steps on weekdays from 8:00 to 20:00. Uses your plan." After a failed run: "The last look failed. <why>".
- Tidy memory at night: "Only when memory has grown. Each run can be undone." After a failed run: "The last tidy-up failed. <why>".
- Tools: one row per server, its status as the line. Folder: its path. Pause: "Its waits and runs wait."
- Delete <name>: "Its chats go to Archived chats. Its folder stays." While it works: "It is working: that stops. Its chats go to Archived chats."
- A room under its last message: "<name> is answering…", "<name> needs your approval", "<name> finished without posting". A worker's request with no title: "Request from the worker for #<n>". A deleted worker's link: "Worker chat was deleted".
- A damaged store: "Your bots could not be read. A copy was kept." (**Show the copy**, **Start again**). One that cannot be opened now: "Another program is using the bots database.", "The disk is full." (**Try again**).
- A paused bot's reminder, on **Try again**: "<name> is paused. Resume it, then try again."

A cause (a failed run, a wait that could not be delivered, a signed-out agent) says what is wrong in plain words
("The bot's agent is signed out.") and never shows an error string.

## Saved logins

A row's menu says Rename, Pause (Resume once paused) and Remove: one word each, no "automatic switching" in the label. A
paused login shows a "Paused" badge whose tooltip says "Automatic switching skips this account", and the word "Paused"
after its plan in the account picker and beside it in the fallback order. Spend reads "Spent today" with "Estimate at list
price, from this computer's requests." and days read "Dec 23: 42% at most", the way the Estimated cost chart names them.
A chart or line with nothing to show is left out, never an empty note.

## Guard

`tests/copyLength.test.ts` (a scoped invariant selected by its guard or dependency edges) reads every prose string on the
approval cards, the computer-use strips, browser, sign-in and download notices, refusals and the Browser and Computer use settings
(`scripts/copy-length.mjs` finds string and template literals and JSX text, counting each `{…}` as 8 characters)
and fails on one longer than the cap: 60 characters on a card (Claude Desktop's longest card question,
"Allow Claude to use {domain} in Chrome on your computer?"), 72 on a notice, strip or settings row. Strings the model reads rather than the user (hand-off instructions,
tool results) are listed in its `LONGER` table with why; an entry that no longer matches fails too, so the
list only shrinks. Every `src/components` file named `*Notice*`, `*Strip*`, `*Card*`, `*Banner*` or `*Hint*` is
scanned by name, so a new one is covered when it's created; add a new approval card file to its `CARDS`, and any other
notice or settings file to its `NOTICES`.
