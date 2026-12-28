// What the window says about a GitHub CLI call that failed: no GitHub remote, not installed, nobody signed in, a limit, or gh's own first line.
import { ghProblem } from '../../shared/triggers/ghProblem.mjs';
import { t } from './i18n';

type Failed = { stdout: string; stderr: string; code?: number | string };

/** Whether this person does not use gh at all: it is not installed, or was never signed in to. A sign-in that ended is a failure. */
export const withoutGh = (r: Failed) => r.code === 'ENOENT' || /to get started with github cli/i.test(r.stderr);

/** Why the call failed and what to do about it, in one line; null when gh only knows it in its own words. */
export function ghAdvice(r: Failed): string | null {
  // before the sign-in: gh's words for a GitLab project end in "use `gh auth login`" too, and are the same for a company's GitHub it doesn't know
  if (/known GitHub host/i.test(r.stderr))
    return t('This repository has no GitHub remote. For GitHub Enterprise, run `gh auth login` for its server.');
  if (/no git remotes/i.test(r.stderr)) return t('This repository has no GitHub remote.');
  const { reason } = ghProblem(r);
  if (reason === 'sign-in') return t('GitHub CLI isn’t signed in. Run `gh auth login` in a terminal.');
  if (reason === 'unavailable') return t('GitHub CLI isn’t installed. Install it, then run `gh auth login`.');
  if (reason === 'rate-limited') return t('GitHub is limiting requests. Try again in a few minutes.');
  return null;
}

/** The same, else gh's own first line. */
export const ghSaid = (r: Failed) => ghAdvice(r) ?? (r.stderr.split('\n')[0] || t('GitHub did not answer.'));
