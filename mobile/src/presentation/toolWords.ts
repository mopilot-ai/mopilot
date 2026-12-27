// The words of a run of steps, made when they are drawn or kept (so they follow the phone's language): what was done, what runs now, and what of it failed.
import { t } from '../ui/i18n/catalog';
import type { Row } from './thread';
import { byKind, countOf, stepLine, underWay, type Kind } from './toolRuns';

/** A run's line in the parts it is drawn in. */
export type RunWords = {
  line: string;
  /** What ends the line when something failed (", 1 failed"): drawn in red, and never cut. */
  failed: string;
  /** The line itself says that it did not work ("Couldn’t edit a.ts"). */
  bad: boolean;
};

const DID: Record<Kind, string> = {
  read: 'transcript.didRead',
  search: 'transcript.didSearch',
  edit: 'transcript.didEdit',
  run: 'transcript.didRun',
  web: 'transcript.didWeb',
  agent: 'transcript.didAgent',
  other: 'transcript.steps',
};
const DOES: Record<Kind, string> = {
  read: 'transcript.doesRead',
  search: 'transcript.doesSearch',
  edit: 'transcript.doesEdit',
  run: 'transcript.doesRun',
  web: 'transcript.doesWeb',
  agent: 'transcript.doesAgent',
  other: 'transcript.doesSteps',
};

/** Where steps worked, after their line ("Clicked · Chrome"): your own browser rather than the computer's. */
const PLACE: Record<string, string> = { chrome: 'Chrome' };
function placed(line: string, steps: readonly Row[]): string {
  const surface = steps[0]?.surface;
  const place = surface && steps.every((step) => step.surface === surface) ? PLACE[surface] : undefined;
  return place ? `${line} · ${place}` : line;
}

/** A step's own words that it did not work, whole: there is no part of them that says what it was. */
const DID_NOT = /^(?:Couldn’t |A command failed$)/;
/** What ends a line this phone kept from a run that failed, in either language it speaks. */
const KEPT_FAILED = /(?:, (?:\d+ )?failed|，(?:\d+ 个)?失败)$/;

/** One step's line, or a kept one: "npm test failed" is the step and, apart from it, that it failed. */
function lone(step: Row): RunWords {
  const line = stepLine(step.text);
  if (DID_NOT.test(line)) return { line, failed: '', bad: true };
  if (step.state === 'failed') return { line: line.replace(/ failed$/, ''), failed: t('transcript.itFailed'), bad: false };
  const kept = KEPT_FAILED.exec(line)?.[0] ?? '';
  return { line: line.slice(0, line.length - kept.length), failed: kept, bad: false };
}

const said = (line: string): RunWords => ({ line, failed: '', bad: false });
const lower = (words: string) => words[0].toLowerCase() + words.slice(1);

/** One line for a run: what is under way while it runs, else what was done, and how much of it failed. */
export function runWords(steps: readonly Row[], running = false): RunWords {
  const now = underWay(steps, running);
  if (now.length === 1) return said(placed(stepLine(now[0].text), now));
  if (now.length) {
    const kinds = byKind(now);
    const [kind, of] = kinds.length === 1 ? kinds[0] : (['other', now] as const);
    return said(placed(t(DOES[kind], { count: countOf(kind, of) }), now));
  }
  // one step, or one thing done several times
  if (new Set(steps.map((step) => stepLine(step.text))).size === 1) {
    const words = lone(steps[0]);
    return { ...words, line: placed(words.line, steps) };
  }
  const kinds = byKind(steps);
  const line = kinds
    .map(([kind, of], i) => {
      const count = countOf(kind, of);
      // what has no name of its own ends the line: "Ran 3 commands, 2 more steps"
      if (kind === 'other' && i) return t('transcript.moreSteps', { count });
      const words = t(DID[kind], { count });
      return i ? lower(words) : words;
    })
    .join(t('transcript.join'));
  const failed = steps.filter((step) => step.state === 'failed').length;
  return { line: placed(line, steps), failed: failed ? t('transcript.someFailed', { count: failed }) : '', bad: false };
}

/** The whole line as text: what a screen reader says, and what the phone keeps of the run for the next visit. */
export function runText(steps: readonly Row[], running = false): string {
  const { line, failed } = runWords(steps, running);
  return `${line}${failed}`;
}

/** What the steps of a run are called together, over the sheet that lists them: "3 commands", "5 steps". */
export function stepsTitle(steps: readonly Row[]): string {
  const count = steps.length;
  const kinds = byKind(steps);
  if (kinds.length === 1 && kinds[0][0] === 'run') return count === 1 ? t('transcript.command') : t('transcript.commands', { count });
  return count === 1 ? t('transcript.step') : t('transcript.steps', { count });
}
