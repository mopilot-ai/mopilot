# Long idle chats and the prompt cache

Claude keeps a chat's prompt cached for one lifetime after its last request (one hour on a subscription, five minutes on an API key). A long chat that comes back after that re-reads its whole context at full price. Three pieces make that cheaper. What they cannot do: with the cache gone, a compaction reads the long context once as well. What gets cheaper is every message after it.

- **Cache stamp.** Main's context service (`electron/context/contextService.cjs`) stamps each Claude Code chat's snapshot with `cache: { at, ttlMs }` on every request. The lifetime is what the request's usage reports (`cache_creation.ephemeral_*`); when it reports none, `CACHE_TTL_MS` in `shared/cacheIdle.mjs` is the only place that names the fallback. A machine chat has no context reading in this app, so it shows no line.
- **Codex.** A request of a turn begun in this run stamps a Codex chat too, with six hours (`CODEX_CACHE_TTL_MS`; Codex reports no lifetime). The reading repeated when a chat is reopened stamps nothing. It gets the same notice and is never compacted by itself.
- **Notice.** Over 150,000 tokens with the cache expired, the composer shows one line (`IdleCacheNotice.tsx`): the next message re-reads about N tokens, with Compact first and a dismiss. Compact first runs the existing compaction, then sends the draft waiting in the box; when the compaction is refused the draft stays and the line says why. Dismissing holds for that chat until its next message, also after a reload; after three chats it is not shown again (`idleCacheDismissedIn` in the prefs, `src/lib/idleCacheHint.ts`).
- **Setting.** Settings → Claude Code → Advanced → "Compact long idle chats before their cache expires" (off by default). While the app runs, `electron/session/idleCompaction.cjs` compacts a chat in the minute before its cache expires, once per idle period. It never acts on a chat with a turn, queued message, background task, approval or question, goal, pending switch or compaction under way, a chat anyone may be writing in, a chat billed per use (an API key, MoPilot credits, the user's own provider), or whose own login has under 10% usage left.

## Nobody asked, so nobody is told

A compaction main starts on its own is silent: its item carries `opts.silent`, and its turn (`activeTurn.silent`) is told to none of the services that follow a turn's end. `ChatController.end` skips the finished hooks (`finishTurn` in `electron/session/userTurn.cjs`: routines, watchdog, notes to a linked session's parent, keep-awake, the PR monitor, MoMo's passes) and the turn-end notification (so no sound, no attention-feed entry, no push), and the dispatch guards are not run for it either, so what they start is never left unfinished. The window leaves out the unread mark, the move up the sidebar and the turn count (`src/store/silentTurns.ts`). The person's own `/compact`, a Retry and Compact first are not silent and keep all of that.

What waited for the chat to be free is told through `onFreed` instead (`ChatController.end` and `finishTurn`): the orchestration's queue, a parent's wake-up and a stop in progress go on (`orchestration/service.cjs freed`); no note goes to a parent and no watch runs. Every other listener of `onFinished` must not hear of it, and none does: routines, the watchdog, the PR monitor, keep-awake, MoMo's passes, browser tabs, auto-route, plan approvals, the CLI's `wait` and the continuation after a limit. The silent turn also opens no file snapshot (`turnSnapshots.cjs`), runs no dispatch guard, never moves the chat to another login (`claudePreflight` is skipped; a limit only marks the login), tells no failure hook, and does not end as a crash: a harness that quits under it ends it as a failed silent turn that drains the queue. A usage-limit timer that fires while it runs waits for it (`limitContinue.cjs`).

The command the app sends is the chat's own `/compact` recorded as a hidden authored input (`opts.hidden`), so no bubble the person never wrote is drawn, live or read back; a paired phone still shows it as text.

The row says it was automatic ("Context compacted while idle") only for the turn main started: `ContextService.compactionSizes` asks whether that chat's running turn is silent when the boundary arrives, so the mark ends with the turn however it ends, and a later compaction of the person's reads as theirs.

## What holds it back

A chat the controller would hold, refuse or queue a message for is never compacted (`heldByController` in `electron/app/idleCompaction.cjs`): one not listed (archived or deleted), one being moved, a machine's, Voice's, or whose folder is being changed; also one its own native app or Remote Control has, and one whose next turn would run on another model, effort, speed or login than the last (the compaction would build a cache the next turn does not read). The last look at the setting and the box is taken again at the start, after the awaits on the way. Claude Code has a setting of its own for the same thing (`idleCompaction` in its user or managed settings): when it is on, ours holds.

Accepted as they are: an account whose usage is unknown is compacted; "typing" covers this Mac's windows only, not a phone's box; after a restart a compacted chat ranks by its transcript's own time.

## Is the person writing

Each window tells main, at once and not after the draft's save delay, which chats hold something in their box (words, files, audio, a quote): `src/lib/composerActivity.ts` to `electron/platform/composerActivity.cjs`. A window that is open and has not answered yet counts as writing in every chat; with no window open nobody is.

## The compaction row

The answer before a compaction stays in view with the row under it, live and read back (`splitTurn` in `src/lib/asyncQuestions.ts`): a compaction never folds the last reply away. While the chat compacts, the row is its one running line (`useCompacting`). For every agent that reports it, the row shows a running state, a failure with Retry, and merges adjacent compactions. The size before and after is Claude Code's (`compact_metadata`), kept in the snapshot by the row's id; Codex and ACP agents do not report one, so their rows show none. All rows of a chat read the facts from one subscription (`CompactionFacts`).

A Codex compaction row says only the size before it ("182k tokens before"): the context size when the compaction item started, kept by that item's id. Nothing in Codex's protocol types or recordings shows that a later token report measures what was left, so no size after is shown. ACP agents keep their rows as they are.
