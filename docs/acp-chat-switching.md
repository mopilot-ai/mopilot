# Switching a chat across harnesses

## Change contract

The user keeps one MoPilot chat, its project, worktree, draft, history and owned browser tabs when
switching between Codex, Claude Code and any admitted ACP harness, including two different ACP
harnesses. Confirmation applies to the next message. A switch selected during a turn waits for that
turn to finish. Cancel leaves the current harness selected. Switching changes the underlying native
session, not the user-visible chat identity.

Main owns the ordered segment list and message queue. Native-session keys include the complete harness
kind; two ACP harnesses returning the same session identifier must never share history, settings or
events. A retired segment cannot change the current segment's approvals, options or running state.
Native tools bind to the stable chat before their session opens, including with no window present.

The ChatController serializes sends and switch effects per chat. Independent chats can switch
concurrently. Metadata edits made while a switch prepares survive. A failed session preparation or
segment write leaves the old selection authoritative and the message queued for retry. Stop during
preparation prevents dispatch; prepared context remains attached to the queued message as in the
existing switch contract.

A switch never leaves the chat with more access than it had. Plan stays Plan, or the switch says the target has no plan
mode and the chat stays where it is. Full access asks before it carries, and a target with no equally safe mode keeps
the chat on its agent until the user taps a choice that names the looser level. The server can switch this off with
`chat.switchKeepsAccess` (`shared/switchAccess.mjs`, `electron/session/switchPermission.cjs`).

Every switch nobody confirms in MoPilot's own window is automatic (`auto` on the pending switch, `PendingSwitch.auto`),
and the mark has three values: `'step'` a usage limit or the fallback order; `'route'` Global Auto
(`sessionSettings.routeHarness`); `true` an agent's tool (`sessionSettings.switchHarness`), the phone and the Chrome side
panel (`chromePanelOptions.switchTo`), and every change of agent on a machine's Host (`host/src/hostSwitch.mjs`). The
command line has no way to switch. Only a pick from the switch sheet keeps its tap, also when a tool asks for the same
agent, and a mark already waiting stays as it is. An automatic switch has nobody to tap, so it takes the lower row or is
stopped, whatever the flag says, and a stop never holds a message:

- Usage limit and fallback order (`'step'`): the step is skipped and the next one tried.
- Global Auto, the phone, the side panel, an agent's tool and a Host: refused at once with the reason when the target's
  modes are known before the switch (`electron/session/switchPreflight.cjs`); otherwise the pick is dropped at the send
  and the message goes out on the agent the chat is on, so nothing is lost and no retry meets the same refusal. The
  runner reports the drop (`ChatController.onSwitchSettled`), and only then Global Auto leaves that agent out for the
  chat while its access is the same: a Stop, an Undo, a failed start or an account limit is never remembered.
- An isolated chat (MoMo's change of brain) is never refused or lowered: its mode is pinned.
- A chat on a machine follows the same rule on the Host. Full access goes down to the next row, a Plan chat whose target
  has no plan mode stays and its message goes out at once, and the Host drops the held choice and tells its clients. No
  machine is asked anything new, an older Host behaves as before, and the person raises the chat again with the composer's
  own permission control. A chat continued from another Host on the same agent (`ps.continue`) keeps its access.

A switch that lowers Full access says so where the user finds it later: the divider that marks the change of agent reads
"Full access lowered to Approve for me" (what the switch did, so it stays true once the chat is raised again; the row is
named as the composer's permission menu names it; saved with the segment as `handoff.lowered`; the phone shows the words
in the divider text), with one action, "Allow Full access", that raises this chat now (`src/session/raiseAccess.ts`). The action stands only on the latest divider, only while the chat
is on the row the switch left it on, and says so when the write was refused (the button stays). A change of access by hand
after the move removes it.
Settings → General → "Keep Full access when switching by itself" (`keepFullAccessOnAutoSwitch`, off by default) lets the
three moves its line names, a usage limit, the fallback order and Global Auto (`'step'` and `'route'`), carry Full access
to an agent that has it. An agent's tool, the phone, the side panel and a Host always lower it. Only the user can set it:
it is not on `set_setting`'s list.

## Handoff and recovery

Automatic handoff sends conversation text inside a hard cap of 40% of the target model's context window,
counted in tokens (about one token for each Chinese, Japanese, Korean or emoji character and a third of one
for any other character). The window is the real one when main knows it: what a chat measured for that
model, or the model list of an agent that has one (opencode); for a model nobody has measured it is a guess,
200k for Claude Code and Codex and 128k for any other agent. The newest turns go in full with the user's
annotations, diff comments (file and lines), attached file paths and the agent's replies given mid-turn;
older turns shrink to one line; the oldest are only named. The text names what it shortened or left out by
stable turn id (`t12` is Turn 12 of the chat). Where MoPilot's tools reach the target now (its capability
record says so), the new agent reads those turns back with `list_events` (`session_id: "self"`,
`turns: [...]`), which reads this chat only. Any other agent, on the Mac or on a Host, is told the path of
the full history in the chat's private folder (`handoff-history/`, removed with the chat), or to ask the
user when the file cannot be written. A conversation that cannot fit the window in any useful form is not
sent: the switch says so in one line and the sheet's choices (summary, workspace only, another model) stay.
Up to three earlier pictures that still exist go again beside the message when the target takes images;
they are not the user's attachments, so the transcript, a reload and a retry's draft never show them as
sent with that message, and each takes a fixed share of the budget. Each switch stores a receipt with the
segment (`handoff.receipt`; a Host journals it too); the switch divider opens to it and to the exact text.
The chip above the composer names the company the conversation (or the summary) goes to on every path.
Workspace and held targets are always included. Workspace-only handoff deliberately omits conversation. Codex and Claude Code can also
write a summary in a hidden fork; ACP sources offer automatic and workspace-only handoff because the
generic ACP contract does not promise an isolated summarization fork.

Returning to a live or successfully reopened native session sends only intervening conversation. If
an ACP session cannot reopen and the host replaces it, automatic handoff sends the full conversation
instead. A prepared replacement keeps this obligation across failed segment writes and restarts until
its transcript records a successfully completed prompt after the latest session creation. This
distinction follows durable native-session evidence, not a harness-name
allowlist. Reopening the UI rebuilds every segment from its native history and continues the active
ACP stream without duplicating turns. Earlier sessions stay out of the sidebar.

A first-tier chat's saved permission choice does not become a parent-imposed cap when its ACP
destination starts. The adapter settings reader consults the durable linked-session journal: a linked child retains its saved cap across a switch, including
refusing dispatch when the destination cannot represent it. Until that journal is available, a
possible inherited cap stays in force. Returning to the first-tier session retains its own saved
configuration. A replacement native session must establish permission ownership again: a user turn
before the latest native-session record cannot waive a linked child's inherited cap. Context
handoff and permission initialization use the same generation boundary.

ACP models and settings remain the agent's own: a new session starts on its configured defaults; a
returning session restores its recorded choices. Switching never silently maps a first-tier account,
goal or multi-agent setting onto an ACP harness. The shared UI names the selected harness and reports
unavailable operations accurately.

Session updates may arrive while preparation still owns the native session provisionally, before its
segment commits. Every translator-cache read revalidates its stable chat owner, including live replay,
close events and delayed stray-turn cleanup. A translator created by an early command catalog cannot
capture the committed chat's reply, and its timer cannot end a later owner's turn.

Approval cards and notifications name the requesting native harness, even after the chat switches.
Main publishes only a sanitized display kind and retains private answer ownership separately. Host
cards keep their explicit harness hint; legacy cards retain native-segment lookup, while an explicit
unidentified origin uses a neutral label. The window and Chrome side panel share this resolver.

The model picker, permission slot and command controls resolve the same current-or-pending destination
through `useComposerHarness`; reference-read ownership uses the same pending-target resolver. The
composed UI test exercises the current/pending family matrix through actual send and retries after a
pending destination changes during reference preparation: a
model-picker-only test cannot establish that the surrounding composer accepts the new target. Its
fixture must preserve the production distinction between an ACP kind and the ACP family.

MoMo's brain picker uses the same pending-switch mechanism, retaining the main chat and queued input.
ACP brains use their session's own model instead of requiring a first-tier model id. Existing
confinement and availability checks still decide which harnesses can run MoMo.

## Automatic switching and billing

With **Switch harness at a usage limit** on (Settings → General), a chat whose harness has run out moves in
place to another admitted harness that switches in place (`switchesInPlace`): Codex, Claude Code or an ACP
harness (`electron/app/limitContinue.cjs`). The pending switch uses `mode: 'auto'`. An ACP destination takes
the transcript handoff, because ACP has no summary fork, and opens on its own saved model. A MoMo chat never
switches; it waits for its brain's quota.

The destination is `chooseHarness` (`electron/session/orchestration/autoHarness.cjs`). `start_session`'s
harness `"auto"` and its usage-limit restart offers use the same function. Each candidate's usable login is
classified as one of:

- **subscription**: a Codex or Claude Code login other than an API key or credits (a CLI login kept in the
  keyring is not listed in the registry and counts as a plan), an ACP harness whose plan usage main reads, or an
  ACP quirk that declares `loginBilling: 'subscription'`;
- **unknown**: any other ACP harness's own sign-in, such as opencode on the user's provider keys;
- **pay per use**: an API key or MoPilot credits.

Ranking is: usage left (a nearly spent harness only when nothing else can take the work), then billing
tier, then the parent's own harness, then the most usage left.

**Automatic switching may use** (`autoSwitchBilling`, `shared/limitPolicy.mjs`) defaults to
**Subscriptions only**. Under it, a harness other than the parent's own that is pay per use or unknown is
never picked, and `considered` says why. Staying on the parent's own harness is the user's own billing
choice, not a switch. **Subscriptions first, then pay-per-use** allows every tier in rank order.

No quirk declares a subscription login today. Copilot CLI bills token-based credits and can use the user's
own provider key, and the other agents' sign-ins can be provider keys too. The automatic switch's divider
names the destination and its billing, for example "Usage limit reached. Continued on Claude Code (API key,
billed per use) · Opus".

## Fallback order

Settings → General → **Fallback order** lets the user switch on a list of
up to three agents or logins. Nothing moves without that list (the server can switch the feature off with `shared.fallback.chain`). A move is a switch with nobody to tap, so it keeps the chat's access: it never lands on a wider mode than the chat had, and holds the step, saying so, when the next agent has no equally safe mode (`tests/fallbackNeverWidens.test.ts`). It applies to chats on this Mac, not MoMo's chats or chats
on another machine; a Host composes its own from the same pure parts (`shared/failureReason.mjs`,
`shared/fallbackChain.mjs`).

- **Reasons** (`shared/failureReason.mjs`): usage limit, overloaded, signed out, will not start, model gone. Anything else
  (a refusal, a full context, a Codex session budget, a Stop) ends the turn as before.
- **Rests** (`electron/session/harnessRests.cjs`, saved per login): 1, 5, 25 then 60 minutes for repeated failures; a usage
  limit until its reset, or an hour, and never more than seven days. A lost model rests nothing. A resting step is
  skipped by every chat. A message that did not start counts against an agent only when its error is the agent's: its
  binary would not spawn or its handshake never finished. A missing file or folder of the user's rests nothing.
- **Moves** (`electron/session/fallbackMoves.cjs`): a failed turn sends `Continue` on the next step; a message that never
  started is sent there as it was. Each step is tried once until the chat gets an answer. **Automatic switching may use**
  applies to every step. A used-up quota moves only after an account pool that moves by itself has no login left, and waits
  for the reset when no step can take it. A login step needs a harness that routes by chat and a login billed as the chat's
  lane allows; a chat that had no login of its own gets none back. A switch the user chose is never replaced, and a Stop
  during a move sends nothing.
- **Going back**: the first message after the first choice's rest is over goes back to it; a lost model keeps the chat on
  the fallback. A return that does not start sends the message where the chat is.
- **Ahead of a limit**: with less than 5% of the usage left (where the plan's usage is read), the next message is readied
  for a step with more left, as a pending switch the user can cancel; it goes back once 10% is available again.
- The chat shows each move: the switch divider, a line above the composer with **Switch back**, which is the user's own
  choice of the first harness.

## Failure scenarios and prevention

The root-cause class is `cross-harness-gaps`: the switch table, picker and history stitcher implemented
only the first-tier pair despite the stable-chat architecture supporting additional native kinds.
The previous acceptance spec asserted this restriction. Replace that expectation with a cross-family
behavior matrix, including two distinct ACP harnesses, rather than adding a special OpenCode path.

Applicable scenarios are A1-A5 (serialized sends, stop, retired events and retry), W1-W3 (metadata and
segment persistence), B1-B4 (session creation, load/replacement, history and errors), and I1-I5 (opaque
native identities, full harness kinds, segment slicing and consistent surfaces). A6 also covers cached translator ownership and delayed stray-turn cleanup across a segment commit.
W4 is inapplicable: no new process-wide paths or rendezvous.
B5 remains owned by the existing ACP RPC timeout and provider-stall paths; switching adds no prompt
or autonomous retry loop. B6 uses the existing claim-before-open tool ownership contract.

Forking a chat containing ACP segments remains unavailable until its adapters support native forks;
it must fail explicitly rather than return an incomplete history. This is a distinct operation from
switching and does not block continuing the chat.
