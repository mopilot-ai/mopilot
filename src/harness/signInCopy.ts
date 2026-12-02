// The short words a basic harness's sign-in says about itself: a method in the app's own verb, its failure in one
// sentence, and its plan without the harness's own name around it. The agent's full text stays available as a tooltip.

const MAX = 90;

/** A sign-in method in the verb every agent's button uses ("Log in with Google", "Login with Kimi" -> "Sign in with …"). */
export const signInName = (name: string) => name.trim().replace(/^(log ?in|sign ?in)\b/i, 'Sign in');

/**
 * A sign-in failure as one short sentence: the agent's message without the harness's name or "Couldn't sign in:", up to
 * its first ';' or sentence end ("Antigravity: Couldn't sign in: no license; configure x" -> "No license.").
 */
export function shortSignInError(text: string, label: string): string {
  let t = text.trim();
  if (t.toLowerCase().startsWith(`${label.toLowerCase()}:`)) t = t.slice(label.length + 1).trim();
  t = t.replace(/^couldn'?t sign in:?\s*/i, '');
  const end = t.search(/;|\.(\s|$)/);
  const first = (end >= 0 ? t.slice(0, end) : t).trim();
  if (!first) return "Couldn't sign in.";
  const sentence = first[0].toUpperCase() + first.slice(1);
  return sentence.length > MAX ? `${sentence.slice(0, MAX - 1).trimEnd()}…` : `${sentence}.`;
}

export { shortPlan } from '../../shared/shortPlan.mjs';
