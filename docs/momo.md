# MoMo

This page owns MoMo's lasting behaviour: what it is, how its home, sources, notices, notes, tasks and gate work, and what is verified by which suite. Behaviour that has not reached main is marked **not landed** with the pull request that carries it; it is the approved design, not shipped code.

| Part | On main | Where it lives otherwise |
| --- | --- | --- |
| Invite gate and kill switch | landed | `electron/momo/access.cjs`, flag `momo.enabled` |
| View contract for the clients | landed | `shared/momoView.ts` |
| Notice pipeline core (sender check, limits, brief builder) | landed, nothing wired to a Host | `shared/momoNotice/` |
| Notes, gate and learning core | landed, nothing wired to a Host | `shared/momoCore/`, [momo-core](momo-core.md) |
| Task manager core | landed, nothing wired to a Host | `shared/momoTasks/` |
| Home record, lease, turn ledger, move, services | landed, flag-gated (`momo.home`, default off) | #5496 |
| Client home methods and the scripted home | landed | #5496 |
| Google connector | landed on a Host, flag-gated | #5544 (train), `shared/momoGoogle/`, `host/src/momoGoogle.mjs` |
| Scheduler, brief delivery and push | landed on a Host, flag-gated | #5544, `host/src/momoScheduler.mjs`, `host/src/momoDaily.mjs` |
| Gate, learning, notes, notices and tasks on a Host | landed, flag-gated | #5544, `host/src/momoServices/` |
| Mac surfaces | landed, flag-gated (`momo.home`) | `src/components/momo/home/` |
| iPhone surfaces | not landed | #5485 |

MoMo is MoPilot's personal assistant: mail, calendar, notes and errands. It is not a coding-agent orchestrator. It lives on one machine you pick (its home), keeps working when the Mac app is closed, and behaves the same from the Mac and the iPhone. It is invite-only: an account the server did not invite sees nothing of it.

Each part sits behind the flags below. Change-specific validation belongs in the pull request, not here.

## The home and the lease

**Landed** behind `momo.home` (default off) with #5496: the home record, lease epoch, turn ledger and `host/src/momoServices/`. **Not landed:** the relay table `relay_homes` (proposed, not built); the local authority is the two Hosts' records.

One home record exists per user: `homeMachineId`, `leaseEpoch`, `state`, `stateSince`, `lastSeenAt`, `moveId`, `bundleHash`. States are `running`, `moving`, `asleep`, `needs-update` and `needs-sign-in`. The Host derives running, moving and needs-sign-in from its own status; the client derives asleep (no heartbeat) and needs-update (Host build below the protocol).

- `leaseEpoch` is a fencing token, +1 on every move and nothing else changes it. Only the Host holding the current epoch acts. Every outbound action (a Google call, a draft, a calendar write) and every push carries `home.stamp()`; a stale stamp is refused by the Host. Code acts through `home.stamp()` and `home.current(stamp)`, never by reading the record.
- The record changes only by compare-and-swap on the epoch (`HomeAuthority`). The local authority is the two Hosts' records; the relay table `relay_homes` is proposed, not built.
- Every message is a turn. The device saves the turn (UUID `turnId`) in its outbox before sending; the home writes `accepted` before acting; later states are completed, failed, cancelled, interrupted, unknown. After an uncertain delivery the device asks the ledger by id and never resends. A second turn in a chat with an unsettled one gets `busy`. A message written while the home sleeps was never sent, so it sends when the home is back.
- The conversation is one stream of rows (`host.momoRows`), drawn the same on the Mac and the phone. A turn of the main chat writes the owner's words under its own turn id as it starts (a device's own outbox row is replaced by the home's, never shown twice) and MoMo's reply, or the harness's failure in its own words, when it ends; a turn a Host stopped without ending it writes the restart's reason. A background run's turns, a turn with no words and a steer into a running turn (which stays in the chat's own thread) add none, and only the current main chat's turns are here: a brain change makes the old chat a previous one. A fresh client follows every page, so the newest turn is in the chat, and a row keeps 8,000 characters. Both clients therefore see a message sent on either, and MoMo's answer to it.
- Services plug in by folder (`host/src/momoServices/<name>.mjs`) with `start`, `pause` and `wipe` hooks, keep state under the home's sealed storage (so it moves and resets with no extra code), and register methods by folder.
- Client methods: `momo.home.view`, `momo.home.intent` (answers done, or the real cause with the one-click fix), event `momo.home.changed`. A Host offers the `momoHome` feature only while it is the running home and only to a client that may see MoMo. Chats on a Host need the Host chat-journal feature.

An iPhone uses the enrolled home Host's own channel whether or not a desktop responds. To pair without a desktop, open **Add a computer → How to connect → Host** on the phone. Run `mopilot-host enroll-phone` at the target Host's terminal and exchange the short-lived code and reply. The phone proves the Host before keeping the link. Pairing does not create a new MoMo home. An iPhone with no desktop pair cannot prove that the account has no other home, so first-home creation still uses the existing desktop setup. Once a home exists, neither its use nor a terminal migration needs a desktop bridge. Host installation and agent sign-in are done on the target machine.

## Moving the home

**Landed** behind `momo.home` with #5496 (`shared/momoMove.mjs`). Chat transcripts do not move yet (decision pending).

Steps: pause, seal, copy, switch the epoch, resume, wipe. Cancel and Stay work until the switch; after it the new home is the only one.

For two standalone Hosts, use an SSH connection directly from the current home to the target. Both Hosts must be running, paired to the invited account, and able to open MoMo. The target's SSH user must be the user running Host and have `mopilot-host` on the non-interactive SSH PATH. Generate a fresh code with `mopilot-host pair` on each machine, then run `mopilot-host move-momo <ssh-destination>` on the source and enter the source and target codes when prompted. The command uses the normal owner pairing and signed move protocol, not the phone's narrower permissions. You can close the SSH connection after the move. MoMo then runs on the target independently.

If the connection breaks, keep the printed move ID, generate fresh codes, and run `mopilot-host move-momo <ssh-destination> --recover <move-id>` on the source. Recovery checks the same two Host identities and asks the target whether it switched or discarded the move. If the target restarted before switching and no longer has its offer, `--reclaim <move-id>` explicitly resumes the source at a higher lease. It still needs an answer from the original target and never overrides a committed move. Neither command resumes the source based on an SSH failure.

- The old home stops taking turns and schedulers before sealing. A turn in flight finishes or is parked as interrupted, never replayed on the target without asking.
- The target makes a fresh X25519 move key per `moveId` and shows a short fingerprint; the old home seals the bundle to it. The target's dry start makes no outbound calls.
- Moves: notes, journal, snapshots, rules, reactions, matters, tasks, cursors, settings, connector tokens re-wrapped to the target's key, and the audit chain (a "moved" entry is added). Does not move: Claude and Codex sign-ins (the target needs its own), session history of tasks on other machines, pending cards (they expire), push registrations (renewed with the new epoch), chat transcripts (pending decision).
- Two moves racing: the compare-and-swap picks one; the other reads "Another move started."
- A failed move says the cause and offers Retry or Stay; MoMo stays on the old home. A move that finishes while the old home is offline leaves the old home to wipe itself on reconnect and keep a tombstone ("moved to ..."). Moving from a home that is asleep or gone is not supported; wake it first.
- A target that is out of date offers update-then-move.

## Sources

**Not landed** (#5486, #5492). Nothing here has been run against real Google.

Gmail and Calendar, read only. Sign-in finishes on the home: the home makes a one-time consent record (PKCE verifier, `state`, an X25519 key, ten minutes, single use); the client supplies a loopback redirect, catches the code and seals it to the home's key; the home exchanges it, so tokens exist only on the home, sealed at rest, never on the relay or the phone. Sending is a separate, later `gmail.send` consent; a send takes a single-use grant that only the approval gate can mint, otherwise the UI offers Copy or Open in Mail.

Causes the connector reports: `revoked`, `testing_expired` (Google ends Testing-mode sign-ins about weekly), `scope_missing`, `client_rejected`. Each shows "Gmail needs you to sign in again" with Reconnect; notes are kept. Disconnect revokes at Google and erases tokens and cursors on the home. Change detection uses cursors (a per-thread version for Gmail, an etag plus date for Calendar); a cursor that is too old resyncs and shows progress, not an error.

## Routines and the scheduler

**Landed** (`electron/momo/routines.cjs`, `routineStore.cjs`, the app's one scheduler, `schedulerTasks.cjs`). A routine runs in a fresh, isolated, unattended chat on MoMo's one brain on its schedule; a finished run tells MoMo's main chat one paragraph (`routineRuns.cjs`). This is the Mac app's own, ahead of the Host's `host/src/momoRuns.mjs`, which runs the same `MomoRoutines` with no sources check (below).

Before a run starts (scheduled or the user's Run now), the routine's declared sources (the local sources hub's `SOURCE_IDS`: calendar, reminders, files) are checked ready, behind the `momo.routinePreflight` flag read live on every run (#6243). All of them unready: a scheduled run starts no chat, makes no model call and records no run; it is paused with a `blocked` mark on the routine, and MoMo's main chat is told once per mark (`<sources> aren't connected, so this routine is paused…`) — told again only if that telling itself failed, or the missing sources change; a manual Run now refuses outright instead, with nothing posted. Some of them ready: the run goes ahead, but its prompt and the sources hub's scope agree on naming only the ready ones, and say the rest are out of bounds. Once every declared source is ready again, the next due time runs normally and the mark clears by itself — no replay of what was missed. Readiness is only ever checked at a due time, never continuously: a source fixed and then broken again before the next due time was never seen ready by any check, so the existing mark (and its `toldAt`) survives untouched and is not retold. The flag off (its default until rolled out) leaves every run exactly as before this check existed.

## Notice pipeline and limits

**Core landed** (`shared/momoNotice/`: sender check, limits, brief builder, nothing wired to a Host). **Not landed:** scheduling, the day claim, push delivery and the fixed lock-screen text (#4835, #4843). The 50-mail brief note is the core's.

Change detection (no model) feeds narrow pre-checks that may only say quiet, then a reading turn with no tools on a cheap background model, then code-owned limits.

- Answers: `tell_now` (you must decide soon), `track` (a Watching row with a next check), `quiet`. A model failure or unreadable answer is never defaulted: the item is listed in the brief as unsorted and gets no push.
- Limits, applied after the model and never overridden by it: quiet hours (default 22:00-08:00), a daily tell-now cap (6; the brief and catch-up are exempt), one nudge per matter unless the situation materially changes, snooze. Held items lead the next brief.
- Sender check: before a tell-now about money or credentials, Gmail's own `Authentication-Results` from `mx.google.com` must report `dmarc=pass` for the From domain; otherwise the card says it may not be from the sender and offers no reply draft.
- Brief: one per day claimed atomically on the local day key; runs only if on, outside quiet hours, the user was active in the last 7 days, and there is something to say. A quiet day sends nothing. It lists what it could not check and says when more than 50 mails matched. After a sleep or restart the home posts one catch-up card instead of per-item pushes.
- Push: kinds reply, question, approval, brief, catch-up on the existing needs-you wire kind; the lock-screen text is the fixed "MoMo needs you" unless previews are on; answering on one device clears the others.

## Routine results

A MoMo routine's result, or why it didn't finish, reaches the main chat as a note behind the `momo.routineCards` flag (default off, #6243): the mechanism its nudges already use (`electron/momo/routineCardNote.cjs`, `electron/app/momoNudges.cjs`). It shows as MoMo's, starts no model turn, and grows the transcript by one note instead of a reply; the model still sees its routines' recent results in its turn context (`shared/momoContext.mjs`), so it can answer "what did my briefing say?" Off, a run's result is still sent as a message that starts a turn, as before this flag; a Host's own reporter (`host/src/momoRuns.mjs`) always takes that path.

The note carries a real `turnId` (`electron/session/goalOutcomeNotes.cjs` `lastTurnOf`, exposed on `live` by `app/sessions.cjs`) whenever the main chat has had any turn, so opening it never forces a whole-history read the way a turn-id-less note would (`shared/chatNotes.mjs` `notesNeedWholeHistory`); its own text and what reaches the model are both clipped (`NOTE_TEXT_MAX`, `CONTEXT_NOTE_MAX` and a `CONTEXT_TOTAL_MAX` budget across the recent results). The card opens the run's own chat when it had one (`chatId`, archived, not deleted, right after); Open Sources shows only when `reason` is `'blocked'` (its declared sources weren't connected), never for any other reason a run didn't finish. The note also marks the chat as needing the user and pushes, by their notification setting, the same way a nudge does (`notices.needsYou`).

Not yet gated by client capability: an older paired phone that cannot render a `role: 'note'` routine card today has no advertised-capability fallback to the older message card — this needs a wire-protocol addition (the phone has no existing channel to tell this Mac which note kinds it can render) and is tracked as follow-up work under #6243, not part of this flag's own PR.

## Notes

**Core landed** (`shared/momoCore/`, nothing wired to a Host). Making notes from real chat or mail is **not landed**.

Markdown notes with lines. A line has text, origin (stated, inferred, mail), up to five sources, a quote and timestamps. Status is computed: Mentioned once (one source not written by you), Learned (two or more), Confirmed (you wrote or confirmed it), Let go (archived).

The model only proposes add, update and retire; code applies or rejects each op. A line needs a quote found in its cited source after folding case, accents, spaces and quote marks. Secret-looking text and text that reads as an order are rejected. Every applied op writes an undo entry; undo restores a line only if it still looks as the op left it. Confirmed lines change only by the owner in a clean chat. The nightly tidy removes at most a fifth of the lines, never a Confirmed one, and keeps one snapshot. Rejected ops are listed in History with a reason. An owner's standing order ("always send invoices to X") is a suggested rule, never a note. Forget deletes the note; it is not archived. The phone shows notes read only while the home sleeps.

## Tasks

**Core landed** (`shared/momoTasks/`, nothing wired to a Host). Running a task on a machine is **not landed**.

A task is an ordinary MoPilot session on the machine you chose, wrapped in a record with a `done_means` line. It runs on Claude Code, Codex or an admitted ACP agent. States: working, needs you, watching, done, failed, stopped. A finished task is checked read-only against `done_means`; a not-done or unreadable check puts it in needs you, never done. One run plus up to two retries, one more round once if moved to another machine (hard ceiling six runs); the same session failure twice stops offering Retry on that machine; interrupted work is never restarted automatically; at most five tasks work at once; a task cannot create tasks, routines or rules. Unprompted work may only read.

## What becomes memory on the Mac

- Every text a model writes passes one check (`electron/momo/memoryCheck.cjs`, with the Host's own rules in `shared/momoCore/textChecks.mjs`): nothing secret-looking, no hidden characters, nothing that reads as an order to the assistant. It covers the background pass, `momo_memory_save` and the store itself. What the user types in the Memory tab is not checked.
- The background pass takes a fact only when its words come from one sentence the user wrote (or the fact it changes), a sentence that denies something only for a fact that denies too; the daily reflection merges facts already kept and may draw on several, never from MoMo's replies, which can repeat mail or web text. What MoPilot puts into a user message (a harness switch's handoff, referenced chats, selected text) does not count; text the user pasted does.
- A fact that names where something could be sent (an email address or handle, a link, a phone, account or wallet number, a person after "to" or "cc", or after 给 and the like) is kept only on the owner's yes on a card, however it is worded: `momo_memory_save` asks in any chat, and the background pass, which has no card, drops it. A Host's gate asks for such a save or note line, unless an Always allow rule of yours lets that write through. The wording patterns above stay as a second layer. A name with no such word beside it is not recognised, and some harmless facts ("moved to Berlin") ask too.
- `momo_memory_save` in a chat that read private data asks on MoMo's approval card first, with the whole fact on it (at most 180 characters there); while the remembered approvals cannot be read, every chat counts as one. A Host asks through its own gate.
- Open loops keep their own rule (the quote must be the user's) and refuse secrets and hidden characters.

## Gate, cards, learning, rules

**Core landed** (`shared/momoCore/`, see [momo-core](momo-core.md)). The gate on a Host, cards on every device and the Rules page are **not landed** (#5494, #5487).

Gate order: deny rules, then allow rules you made, then ask. Built-in asks (sending to people, payments, credentials, deleting, posting) cannot be allowed away. After a turn read outside content (taint), a send or write to someone not on your list asks every time, even with an allow rule. Unprompted runs may only read; their writes become suggestions.

A card is bound to the exact action and arguments, used once, shows who, what and where, and the first answer on any device wins ("answered elsewhere" on the others). Unattended cards expire after 30 minutes as a deny; cards pending at a Host restart or a move expire. The audit line (hash-chained, intent before the effect) must be written first; if it cannot be, the action is refused.

Learning logs structured reactions (not needed, dismiss, snooze, always allow, draft edit, declined, approved), never silence. Two agreeing reactions on one pattern suggest a rule; an opposite one removes support. A rule that makes MoMo quieter starts on with Undo; one that does more waits for a tap. Rule words come from a template over the pattern, never from mail text. Rules come only from your reactions and words. The Rules page lists learned, yours and built-in rules with their evidence.

## Flags and the invite gate

**Landed:** `momo.enabled` and the invite gate. `momo.home` **landed** with #5496, default off.

`momo.enabled` is a kill switch only; MoMo exists only for a signed-in account the server invited (`electron/momo/access.cjs`). `momo.home` (default off) moves MoMo's chats and stores to a Host. The new surfaces ship behind the same gate. Enabling MoMo for uninvited users or flipping a production flag is the owner's decision.

## Failure states and fixes

The design's list; each row is **landed** only where its cause comes from landed code. Most rows depend on the home and surfaces above and are **not landed**.

Every failure says its real cause and offers the fix in place. Home: asleep (Wake, Move), stopped answering (Try again, Move), move failed (Retry, Stay), target out of date (Update, then move), agent signed out (Sign in on the machine, Use Codex), no agent installed (Install), no longer home (Open the new home), delivery uncertain (Check again, Copy text), phone offline (none needed), home gone (start fresh). Sources: sign-in ended (Reconnect), Google slow (Try now), message deleted (the quote is kept). Notices: notifications off (Open Settings), usage limit (Use Codex when signed in), reading budget used (Read now), brief did not start (Show it now), phone cannot receive pushes (Pair again), failed sender check (Open message, Don't act). Tasks: machine unreachable, agent missing, signed out, at its limit, real error, card unanswered, retry cap, not meeting `done_means`, machine restarted mid-run, home asleep. Cards: expired (Ask again), outcome uncertain after Send (Open Gmail, Ask again), audit log unwritable (Open log folder), home moved while a card waited (Ask again).

## What is verified by which suite

This section says what each suite is for, not that it passed; results live in the PR that ran them.

- Pure cores (`shared/momoNotice`, `shared/momoCore`, `shared/momoTasks`): focused unit tests with 100% line, branch and function coverage enforced by CI, including adversarial and evaluation cases.
- Host behaviour: host unit tests over fake Hosts once the home lands.
- Mac surfaces and journeys: fake E2E specs (`tests/e2e/momo-home-surfaces.spec.ts`, `tests/e2e/momo-journey-*.spec.ts`) through the `ci-cuj` runner, on the scripted home served by main in a dev run. A journey step whose intent no home serves yet is a `test.fixme` naming the lane it waits on. Journeys 3 (asks first and learns) and 5 (notes) have no app spec yet, because the scripted dev home serves no approvals, rules or notes; their steps and lanes are listed in #5957, and their real-Host coverage is the host-accept MOMO steps MO5c (a card approved with `approval.send`) and MO9 (a Host killed while an allowed action runs).
- The real Host: `node scripts/host-accept.mjs --vm mopilot-host-ubuntu --milestone MOMO --keep --out <file>` installs the Host in a Linux VM with the app's installer and drives MoMo over the wire the apps use: grant and start, the scheduler's brief, the reads, a begun and cancelled move, a reclaim, and, through the test-only entry (`scripts/host-test/serve.mjs`, never reachable from a shipped Host), the scripted brain's turn, a planted mail becoming a notice, a task, a card approved with `approval.send`, a Host killed while an allowed action runs (its intent is recorded as uncertain, with a cut-short row), and a move to a second Host on the same machine with the old home fenced. A real model turn needs a signed-in Claude Code on the machine and is reported as not verified without one.
- Not covered by any automated suite: a real Google sign-in, a real iPhone, real model quality on a real inbox. Those are owner-run checks.

See also [Host](host.md), [feature flags](feature-flags.md) and agent development.
