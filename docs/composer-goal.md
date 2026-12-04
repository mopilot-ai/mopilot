# Composer Goal selection

## Reference and behavior

The user-supplied Codex screenshots show a target icon and `Goal` beside the permission picker after choosing Goal. Hovering shows a gray capsule, a filled circle with an X, and `Clear goal`. The objective remains plain text in the composer.

MoPilot now uses that interaction for selection through both the Add menu and the slash menu. Clearing the pending selection preserves text and attachments and does not clear an already running goal. An empty or whitespace objective cannot send attachments alone. Selection is kept with the draft for each chat and the new-chat composer, and comes back with that draft after an app restart.

Sending uses the current typed capability binding through the existing main-process send/queue services:

- Codex: native goal request via the existing `goal` send option.
- Claude Code: native `/goal` command.
- ACP: the advertised Goal passthrough template when the harness declares a native `/goal` command, or MoPilot's managed ACP goal loop (`via: 'polyfill', engine: 'goal'`) when it does not (such as OpenCode).
- An absent, disabled, routed, or unusable Goal binding: disabled menu entry with a reason; a pending selection cannot send until the capability becomes usable again.

Compatibility and chat-reference failures keep the draft and pending selection. Existing send-service error reporting and queue behavior remain in effect after dispatch. Current capabilities determine dispatch after a harness switch. Literal objective content is preserved, including multiline text and replacement-pattern characters.

## Goal pill, card and outcome line

The pill above the composer shows a running goal's time on every harness: the time Codex reports, or for Claude Code the wall time since the goal was set, as Claude Code's own `◎ /goal active` indicator counts it (a resumed Claude goal starts over, as the CLI's does). A goal that stopped at a limit or short of its condition (budget reached, blocked, usage limit, impossible, stopped by an error) is drawn in the limit tone, in the pill and in the sidebar's goal mark; a pause the user asked for is muted. The card's summary line carries the elapsed time, a Claude goal's rounds, and the tokens used when no budget line says them; its reason line says why a goal stopped short (`Why: …` for an impossible verdict, `Error: …` for an error), else a Claude goal's last check.

A met goal leaves the pill on both harnesses. When a goal that was running ends (achieved, impossible, stopped, blocked, paused at a budget, round or usage limit), main writes one line into the chat after the turn it ended in, such as `Goal achieved · 42m 10s · 12 checks · 1.2M tokens`, as a chat note (`electron/session/goalOutcomeNotes.cjs`), so it survives a reload and is written once with or without a window. A pause (the user's, or MoPilot's when it quits or the harness crashes), setting a goal and clearing one leave no line; neither does a Claude goal the CLI dropped after an error, whose own warning line already says so.

## Verification

Run `npm run test:coverage -- --changed --suite composer-goal` before merging, or pass `--changed=<base>` with the pre-change base commit when checking an already merged change. The command measures the actual Composer, its mode chips (ComposerModeChips, with the Goal chip), draft hook, and capability adapter under focused React/DOM unit tests, then enforces 100% coverage of changed executable lines, branches, and functions.

The complete new Goal chip and capability adapter and the modified draft hook also reach 100% line, branch, and function coverage. The large existing Composer is measured only for changed behavior; this is not a claim of 100% coverage of the entire composer. Store changes are type-only. CSS is reviewed separately.

The unit journey covers default/empty state, both menus, selection, cancellation, actual send-service calls and reset, capability and reference failures, retry, per-chat draft restoration, new-chat drafts, native ACP command dispatch, and switching between Codex and Claude bindings. IPC/network services, unrelated controls, and the rich input component are mocked boundaries. No extra app instance, build, broad regression suite, or E2E suite is used. The screenshots establish the visual reference; these unit tests do not establish complete runtime or pixel parity with Codex.
