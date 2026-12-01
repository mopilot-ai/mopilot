// The sign-in choices of a harness whose quirks name a primary method (Antigravity's Google sign-in): signed out, that one
// button, in the verb every agent's sign-in uses ("Sign in with Google"), with each other way the agent offers as a link
// under it and its terminal login once a sign-in has failed; signed in, one "Switch account". A failure is one short
// line under the button (its full text on hover), and never unsigns a signed-in row.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { signInChoices } from '../../../harness/acpLogin';
import { shortSignInError, signInName } from '../../../harness/signInCopy';
import type { BasicHarness } from '../../../session/harness/acp';
import type { SignIn } from './useSignIn';

/** The one action of a harness that is signed in. */
export const SWITCH = 'Switch account';

export function SignInChoices({
  h,
  s,
  again = false,
  main,
}: {
  h: BasicHarness;
  s: SignIn;
  /** already signed in: the primary button switches account, and no other way is offered */
  again?: boolean;
  /** the primary button's class */
  main: string;
}) {
  const { primary, others, terminal } = signInChoices(h);
  if (!primary) return null;
  // the other ways are named, never folded behind a "More"; the terminal is the way out of a browser sign-in that failed
  const links = again
    ? []
    : [...others.map((m) => ({ key: m.id, name: signInName(m.name), title: m.description ?? undefined, go: () => s.signIn(m.id) }))];
  if (!again && terminal && s.failed)
    links.push({ key: 'terminal', name: 'Sign in in a terminal', title: undefined, go: s.signInInTerminal });
  return (
    <>
      <button type="button" className={main} title={primary.description ?? undefined} onClick={() => s.signIn(primary.id)}>
        {again ? SWITCH : s.failed ? 'Try again' : signInName(primary.name)}
      </button>
      {s.failed && (
        <p className="welcome-row-error" role="alert" title={s.failed}>
          {shortSignInError(s.failed, h.label)}
        </p>
      )}
      {links.length > 0 && (
        <div className="signin-others">
          {links.map((l) => (
            <button key={l.key} type="button" className="text-link" title={l.title} onClick={l.go}>
              {l.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
