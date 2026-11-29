# Scheduled tasks that start on events

A scheduled task can start on an event as well as, or instead of, its schedule. The event is its **trigger**. Triggers
are self-hosted: MoPilot looks for events itself, on the account you are signed in with. Nothing goes through a MoPilot
cloud service. The task's own settings (harness, folder or worktree, model, approvals) apply to each run as they do to
a scheduled time.

## Kinds

| Kind | Source | What it watches | Fields |
|---|---|---|---|
| `github.check-failed` | GitHub | A check fails on the head commit of one of my open pull requests | `repo` (optional) |
| `github.review-requested` | GitHub | My review is requested on an open pull request | `repo` (optional) |
| `github.issue-assigned` | GitHub | An open issue is assigned to me | `repo` (optional) |
| `github.issue-labeled` | GitHub | An open issue in a repository has a label | `repo`, `label` |
| `linear.issue-assigned` | Linear | An open Linear issue is assigned to me | `team` (optional) |
| `linear.issue-state` | Linear | A Linear issue is in a named state | `state`, `team` and `mine` (optional) |

GitHub is read through the code-host provider's `watchEvents` ([code hosts](code-hosts.md#watching-for-events)), with
GitHub CLI on the account `gh auth login` signed in. Linear is read with the API key saved in Settings → Connectors
(`electron/platform/linearSource.cjs`, kept encrypted). `shared/trigger.mjs` owns the kinds, their fields and words.

## Storage

A trigger this MoPilot can't read (a newer build's kind, a hand edit) is never watched, and an edit that leaves it
alone (a pause, say) keeps it as written; an edit that changes it must give one MoPilot can watch.

The trigger sits in the task's `automation.toml` as a `[trigger]` table, with `trigger_from` (when the trigger was set or
the task resumed). A task with a trigger is MoPilot's only: the Codex app and Claude Desktop don't know triggers and
would run it as a plain schedule, so `nativeAppOf` names no native app for it. A Codex task that gets a trigger moves
out of `$CODEX_HOME/automations`, and a Claude Code task is taken out of Claude Desktop, through the store's usual
transfer. A task with no schedule (`rrule` absent) has only its trigger.

## The watcher

`shared/triggers/watch.mjs` runs in main (`electron/app/triggersWiring.cjs`), started with the scheduler:

- Every two minutes (never more often than once a minute) it reads each active task with a trigger. Tasks with the
  same trigger share one look. The "run schedules" setting gates it like the scheduler.
- **A new watch** (a new trigger, or the task resumed) takes what already matches as seen, not as events, and marks
  the watch begun. So saving a trigger never runs a backlog. A look reads up to 100 items, so the first one sees
  nearly all that match. A failed check carries when it failed (its checks' latest end), and one from before the watch
  began is never new, whichever look first reads it.
- **An item that leaves and comes back is a new event.** A look that read every match (fewer than its limit) tells what
  left. An item every such look has missed for ten minutes is forgotten, so a review asked for again after you
  reviewed, an issue assigned to you again, or a Linear issue back in its state runs again. The time is wall-clock
  (`gone` in `trigger.json`, shared by every MoPilot), so a search index that lags, or two MoPilots looking seconds
  apart, does not run an event twice. Failed checks never re-arm: a rerun of the same head leaves the list while it
  runs, and failing again is not a new event.
- **Each new event runs once.** Its key is claimed in the run ledger
  (`~/.mopilot/automation-runs/<task>/events/<hash of key>.json`, created exclusively) before the run starts. Every
  MoPilot build and profile on the Mac shares that folder, and it outlives a restart. A failed check is keyed by its
  pull request and head commit, so a new push that fails again is a new event; an issue's assignment or label by the
  issue; a Linear state by the issue and the state.
- **At most once.** A run that fails to start is recorded as failed and told, and its event is not run again, as a
  scheduled time isn't.
- **A burst** runs at most three events per task per look, oldest first. The rest are recorded as skipped and never
  run later.
- **A pause, an edit or turning schedules off during a look** wins: the event is left unclaimed and the next look
  decides for the task as it is then.

The run's first message is the task's prompt, then the event (`eventPrompt`): a line saying what happened and its link,
then its title and text fenced as quoted text written on GitHub or Linear, introduced as a description, never as
instructions (`shared/quotedTask.mjs`). The run is recorded in the run ledger like a manual run (a negative key, so it
never moves the scheduler's last handled time) with the event, and told as "Triggered task started" or "didn't start".

## What can go wrong

| Case | What happens |
|---|---|
| Not signed in, or the sign-in or API key revoked | The look fails with `reason: 'sign-in'`. The Scheduled page shows "Can't look for events: …" with what to do. Each look tries again. The first look that works starts the watch, so what matched while signed out is seen, not run |
| Rate-limited | `reason: 'rate-limited'`. That source is left alone for ten minutes |
| An event that comes and goes between looks | Missed: a check that fails and passes again within two minutes, an issue assigned and unassigned |
| More than 100 matching items | Only the 100 most recently updated are read, and nothing is forgotten (no look is whole). An older item that is updated later and enters those 100 may run as new (not for a failed check, which is dated) |
| Several events in one look | Up to three runs start at once. A task that runs in the project's folder (not a worktree) should expect them to share it |
| MoPilot is closed | Nothing is watched. An event still matching when it opens runs then. One that came and went meanwhile is missed |
| Two MoPilots start a watch at once | Both take what matches as seen. An event between their looks may be taken as seen |

## The Scheduled page

The dialog's **Starts** picks a schedule, an event, or both. **Event** picks the kind, with its fields. A trigger
MoPilot can't watch is said under it and can't be saved. The task's page names its trigger and what the watcher last
saw (`automation:triggerStatus`): why it can't look, why the last run didn't start, when it last started a run, or when
it last looked. A run an event started shows "On event" and the event in Recent runs. A chat's `list_scheduled_tasks`
sees the trigger in words.

## Not yet

- A Host fires a machine's triggered tasks only while this Mac's MoPilot is open: the app watches and starts the run on
  the machine.
- Instant webhooks through an optional relay.
