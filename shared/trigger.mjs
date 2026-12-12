// A scheduled task's trigger (the events that start it beside or instead of its schedule): its kinds, checked fields, words, and the run's prompt with the event quoted as context, never as instructions. Pure, so main, a Host and the Scheduled page agree.
import { quotedTask } from './quotedTask.mjs';
import { ownTable } from './ownTable.mjs';

/**
 * Each kind: its source, what it says, and the fields it takes (`need`: required, `may`: optional).
 * @type {Record<string, { source: 'github' | 'linear', label: string, need: string[], may: string[] }>}
 */
export const TRIGGER_KINDS = ownTable({
  'github.check-failed': { source: 'github', label: 'A check fails on my pull request', need: [], may: ['repo'] },
  'github.review-requested': { source: 'github', label: 'My review is requested', need: [], may: ['repo'] },
  'github.issue-assigned': { source: 'github', label: 'An issue is assigned to me', need: [], may: ['repo'] },
  // a label alone would search every repository on GitHub: it is always one repository's
  'github.issue-labeled': { source: 'github', label: 'An issue gets a label', need: ['repo', 'label'], may: [] },
  'linear.issue-assigned': { source: 'linear', label: 'A Linear issue is assigned to me', need: [], may: ['team'] },
  'linear.issue-state': { source: 'linear', label: 'A Linear issue moves to a state', need: ['state'], may: ['team', 'mine'] },
});

/** What each field may hold. */
const FIELD = ownTable({
  repo: (/** @type {unknown} */ v) => typeof v === 'string' && /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(v),
  label: (/** @type {unknown} */ v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 50 && !/[\r\n"]/.test(v),
  team: (/** @type {unknown} */ v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(v),
  state: (/** @type {unknown} */ v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 64 && !/[\r\n]/.test(v),
  mine: (/** @type {unknown} */ v) => typeof v === 'boolean',
});
const FIELD_WORDS = ownTable({
  repo: 'a repository written as owner/name',
  label: 'a label of at most 50 characters',
  team: 'a Linear team key, like ENG',
  state: 'a state name',
  mine: 'yes or no',
});

/** Whether a task carries a trigger at all (checked or not): such a task is MoPilot's only, never a native app's. */
export const hasTrigger = (/** @type {any} */ a) => !!a && !!a.trigger && typeof a.trigger === 'object';

/**
 * What is wrong with a trigger, in words for the window, or null when it is one MoPilot can watch.
 * @param {unknown} t
 */
export function triggerProblem(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'A trigger needs a kind.';
  const o = /** @type {Record<string, unknown>} */ (t);
  const kind = typeof o.kind === 'string' ? TRIGGER_KINDS[o.kind] : undefined;
  if (!kind) return `MoPilot doesn’t know the trigger “${String(o.kind ?? '')}”.`;
  for (const k of Object.keys(o)) {
    if (k === 'kind') continue;
    if (![...kind.need, ...kind.may].includes(k)) return `The trigger “${kind.label}” takes no ${k}.`;
    if (!FIELD[k](o[k])) return `The trigger’s ${k} needs ${FIELD_WORDS[k]}.`;
  }
  for (const k of kind.need) if (o[k] === undefined) return `The trigger “${kind.label}” needs ${FIELD_WORDS[k]}.`;
  return null;
}

/**
 * The task's trigger, checked and in one field order (so two equal triggers serialize alike), or null: none, or one
 * MoPilot can't watch (an edit by hand, a newer MoPilot's kind).
 * @param {any} a the task
 * @returns {{ kind: string, repo?: string, label?: string, team?: string, state?: string, mine?: boolean } | null}
 */
export function triggerOf(a) {
  if (!hasTrigger(a) || triggerProblem(a.trigger)) return null;
  const t = a.trigger;
  return {
    kind: t.kind,
    ...(t.repo === undefined ? {} : { repo: t.repo }),
    ...(t.label === undefined ? {} : { label: t.label.trim() }),
    ...(t.team === undefined ? {} : { team: t.team.toUpperCase() }),
    ...(t.state === undefined ? {} : { state: t.state.trim() }),
    ...(t.mine === undefined ? {} : { mine: t.mine }),
  };
}

/** Where a trigger's events come from: 'github' or 'linear'. @param {{ kind: string }} t */
export const sourceOf = (t) => TRIGGER_KINDS[t.kind].source;

/** The trigger as a sentence: "A check fails on my pull request in acme/app". @param {NonNullable<ReturnType<typeof triggerOf>>} t */
export function describeTrigger(t) {
  const base = TRIGGER_KINDS[t.kind].label;
  if (t.kind === 'github.issue-labeled') return `An issue in ${t.repo} gets the label “${t.label}”`;
  if (t.kind === 'linear.issue-state')
    return `A Linear issue${t.mine ? ' of mine' : ''}${t.team ? ` in ${t.team}` : ''} moves to “${t.state}”`;
  if (t.repo) return `${base} in ${t.repo}`;
  if (t.team) return `${base} in ${t.team}`;
  return base;
}

/**
 * Which watch a task's events count from: its trigger and the time it was set or the task resumed. A new value is a new
 * watch, whose first look takes what already matches as seen, not as new events.
 * @param {any} a
 */
export function watchOf(a) {
  return `${JSON.stringify(triggerOf(a))}@${Number(a.trigger_from ?? a.created_at ?? 0)}`;
}

/**
 * @typedef {{ key: string, source: 'github' | 'linear', what: string, title: string, url: string, body: string, at?: number }} TriggerEvent
 * `key` names the event for good (a pull request's head for a failed check, an issue for an assignment), `what` says it
 * in a line ("Checks failed on pull request #12 in acme/app"), and title and body are as the site shows them. `at`, when
 * the source dates the event itself (a failed check's end), says it happened then: one before the watch is not new.
 */

const SITE = ownTable({ github: 'GitHub', linear: 'Linear' });

/**
 * The run's first message: the task's own prompt, then the event that started it, quoted as a description of what
 * happened, never as instructions (who wrote its title and text is unknown).
 * @param {any} a the task @param {TriggerEvent} e
 */
export function eventPrompt(a, e) {
  const t = triggerOf(a);
  const event = quotedTask({
    link: e.url,
    intro: `This run was started by the task’s trigger (${t ? describeTrigger(t) : 'an event'}): ${e.what} (${e.url}).`,
    where: SITE[e.source],
    title: e.title,
    body: e.body,
    forTool: true,
  });
  return `${String(a.prompt ?? '')}\n\n${event}`;
}
