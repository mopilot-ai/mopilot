# MCP servers for this Mac

Settings › Connectors › MCP servers is the one list of MCP servers for this Mac. A server added here runs once, in MoPilot's gateway (`electron/gateway`), and every agent can use it: Claude Code, Codex and the other agents. Each agent keeps its own server list on its own page; those servers are not touched here.

## What the page does

- A table of servers: name, how it is reached (a command or an address, a key in its query never shown) and a state: on, needs sign-in, error with its reason, or off. Opening a row shows sign-in, the agents it is offered to, and Remove.
- Add: a command, an address, or a pasted JSON config (`{ "mcpServers": { ... } }`, a bare map or one entry). An address holding a key in its query offers to keep the key apart, as its own credential. A command runs on this Mac: the exact line is shown before it can run.
- Sign in and Sign out (OAuth, or a token for a server that takes one), an on/off switch for the server and one per agent family (Claude Code, Codex, other agents), and Remove.
- Import lists the servers found in Claude Code's `.claude.json` and Codex's `config.toml`; the chosen ones are copied by the main process. Those files are never edited.
- In a chat's Connectors rail, a gateway server that needs sign-in signs in there and has Turn off this server.

## When an agent gets a change

Claude Code's tools are fixed when its CLI starts, so an open chat's next turn starts an idle CLI again when the gateway offers a tool it does not have (`electron/harness/claude/sessionTools.cjs` `lacksNewTools`); one that still runs background work takes it at a later turn. Codex and the other agents read the list when a chat starts, and a sign-in from such a chat's rail says that new chats can use it. The row's agents section says when. A server switched off, withheld from an agent or removed is refused at once in every chat.

## Rules that must hold

- Secrets (env values, headers, tokens, a key kept apart from an address) are saved in the gateway's sealed file and never come back to a window; the list carries only the names of env variables and headers, and nothing is logged with a value.
- A stdio server runs a program on this Mac. The window shows the exact command line (`shared/mcpCommand.mjs`) before it can run, and main refuses to add a command whose line was not the one shown. Import checks the same line against the config it reads again.
- An agent cannot add, switch, import or remove a server: those calls exist only as a window's IPC (`electron/app/ipc/gateway.cjs`), guarded by `tests/gatewayAgentBoundary.invariant.test.ts`.
- A server switched off keeps its saved sign-in, runs nothing and offers no tools; Claude Code's and Codex's own copies of it stay switched off too.
- A server that fails to start says why in plain words (`electron/gateway/failure.cjs`): command not found, could not connect, refused (it needs sign-in), ended at once (its last line of error output, keys hidden), or took too long. Never a raw error code.

## MCP Apps cards

A tool whose `_meta.ui.resourceUri` is a `ui://` page of type `text/html;profile=mcp-app` (protocol 2026-01-26) gets a card
under its tool row, for the servers added here (every agent) and for Claude Code's and Codex's own. Machine chats, the phone
and other agents' own servers show the tool row only, as does an agent whose
tool row does not carry the answer MoPilot's server gave it (it can't be told which call was which). Main (`electron/mcpApps`) owns it: a card exists only for a successful
completed call, from a copy saved then under `<userData>/mcp-apps` (memory only for a chat that is not kept), and goes with
the chat. The page is served at `mopilot-app://<token>/` under a policy header that allows only what the server declared, in
a frame sandboxed without same-origin that cannot navigate. Whatever leaves the frame is a read from its own server, or runs
under the chat's permission or the person's click in the card's own bar, in this order: a block rule, a plan or read-only
chat, an ask rule, then an allow rule, Full access or "Allow for this card" (one tool name). Claude Code hooks do not apply
to a card's call. A message a card offers goes into the composer and is never sent. The `mcp.apps` kill switch draws no card,
declares nothing to a server and saves nothing. Limits: page 3 MB, answer 1 MB, 100 cards or 30 MB a chat, oldest first out.
The page's policy does not cover WebRTC, nor a browser preconnect. A page scrolls only itself, never
the chat, and takes the keyboard only after a click into it (`shared/framePage.mjs`, for every page the app shows in a frame).
A question in a card's bar shows every argument of the call. It takes a click only after it has stood still 0.8 s, and a key
only on a button that has held the focus as long; a press before that, or the bar moving, starts the wait again.
