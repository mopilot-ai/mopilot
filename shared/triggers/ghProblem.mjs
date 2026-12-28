// Why a gh call failed: its kind, and the words the Scheduled page shows. Read by the GitHub triggers and the summary's pull request row.

/**
 * Why a gh call failed, in words for the Scheduled page.
 * @param {{ stdout: string, stderr: string, code?: number | string }} r `code`: 'ENOENT' when there is no gh to run, which says nothing on stderr
 * @returns {{ ok: false, reason: 'rate-limited' | 'sign-in' | 'unavailable' | 'failed', error: string }}
 */
export function ghProblem(r) {
  const said = `${r.stderr}\n${r.stdout}`;
  if (/rate limit|HTTP 429|abuse detection/i.test(said))
    return { ok: false, reason: 'rate-limited', error: 'GitHub is limiting requests right now. MoPilot looks again in a few minutes.' };
  if (/gh auth login|not logged in|authentication required|bad credentials|HTTP 401|token .*(expired|revoked)/i.test(said))
    return {
      ok: false,
      reason: 'sign-in',
      error: 'GitHub CLI isn’t signed in, or its sign-in was revoked. Run `gh auth login` in a terminal.',
    };
  if (r.code === 'ENOENT' || /ENOENT|command not found|executable file not found|is not recognized/i.test(said))
    return { ok: false, reason: 'unavailable', error: 'GitHub CLI (gh) isn’t installed. Install it, then run `gh auth login`.' };
  return { ok: false, reason: 'failed', error: 'GitHub CLI couldn’t look for events. MoPilot tries again.' };
}
