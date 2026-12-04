// What a basic harness's row and its own page both show: its state in a word with the line under it, and the ways
// it signs in (an ACP auth method, or its quirks' terminal login run right there, checked again when it exits).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { ReactNode } from 'react';
import { signInChoices } from '../../../harness/acpLogin';
import { basicAccountView } from '../../../harness/accountView';
import { get as getState } from '../../../store/core';
import { TURNED_OFF, UNSUPPORTED, cancelBasicSignIn, type BasicHarness } from '../../../session/harness/acp';
import { TermView } from '../../panels/TerminalPanel';
import { KeySignInForm } from './KeySignInForm';
import { LoginConfirm } from './LoginConfirm';
import { SavedKeyNote } from './SavedKeyNote';
import { SignInChoices, SWITCH } from './SignInChoices';
import { useSignIn } from './useSignIn';

const STATE: Record<BasicHarness['state'], [string, string]> = {
  admitted: ['Ready', 'ok'],
  checking: ['Checking…', ''],
  // true whether it never signed in or its sign-in lapsed (#2034)
  signin: ['Not signed in', 'warn'],
  unsupported: ["Can't run", 'warn'],
  missing: ['Not installed', ''],
  off: ['Turned off', 'warn'],
};

/** Said under Account on a harness whose models need no sign-in. */
export const OPTIONAL_NOTE = 'Free models need no sign-in.';

export interface BasicHarnessView {
  /** the state in a word, and its dot's tone */
  label: string;
  tone: string;
  /** the line under it: why it can't run, what it needs, or that it is signed in */
  desc: string;
  /** it signs in itself (an auth method or a terminal login); without, a signed-out one needs setting up */
  methods: boolean;
  /** its sign-in, started here or in another window, waits on the harness's own login */
  waiting: boolean;
  /** the ways to sign in: primary on a signed-out harness, "Switch account" once it is known to have signed in */
  signInButtons: (primary: boolean) => ReactNode;
  /** the terminal a login runs in, while one runs */
  loginTerm: ReactNode;
  /** that a saved key is set at its every start, with Remove */
  savedKey: ReactNode;
  /** it runs ready on its own models and its sign-in only connects the user's own providers */
  optional: boolean;
}

export function useBasicHarness(h: BasicHarness): BasicHarnessView {
  // a terminal login runs right here; the harness is checked again when it exits
  const s = useSignIn(h);
  const { login, waiting, signIn } = s;
  // a harness with no sign-in of its own is not said to be signed in, or out: it needs setting up (dsh's key)
  const methods = h.authMethods.length > 0 || !!h.login;
  // opencode: its free models need no login, so its login is a way to add providers, not a state it is in
  const optional = !!h.signInOptional && h.state === 'admitted';
  const [label, tone] = h.state === 'signin' && !methods ? ['Needs setup', 'warn'] : STATE[h.state];
  const desc =
    h.state === 'unsupported'
      ? UNSUPPORTED(h.reason)
      : h.state === 'off'
        ? TURNED_OFF(h.reason)
        : h.state === 'signin'
          ? (h.reason ?? `Sign in to ${h.label}`)
          : h.state === 'checking'
            ? 'Checking that it can run…'
            : optional
              ? 'Ready'
              : methods
                ? basicAccountView(h).line
                : 'Ready';
  const signInButtons = (primary: boolean) => {
    if (optional)
      return (
        <span className="hs-list">
          {!waiting && (
            <button className="btn-pill" onClick={() => signIn(h.authMethods[0]?.id ?? null)}>
              {h.providerConnect ? 'More' : 'Connect a provider'}
            </button>
          )}
        </span>
      );
    // signed in, its one way in switches account ("Login with opencode" beside "Signed in" read as signed out, #1870);
    // several ways keep their names: they are choices (a browser login, an API key)
    // only once it is known to have signed in: Checking… and Can't run may be before any sign-in
    const signedIn = !primary && (h.state === 'admitted' || h.state === 'off');
    const again = signedIn && h.authMethods.length === 1;
    // one named primary method: it alone, the other ways behind a link
    if (signInChoices(h).primary)
      return (
        <span className="hs-list">
          {waiting ? (
            <button className="btn-pill" onClick={() => cancelBasicSignIn(h.id)}>
              Cancel
            </button>
          ) : (
            <SignInChoices h={h} s={s} again={signedIn} main={`btn-pill ${primary ? 'primary' : ''}`} />
          )}
        </span>
      );
    return (
      <span className="hs-list">
        {/* while one waits, Cancel stands in for the ways to sign in */}
        {waiting && (
          <button className="btn-pill" onClick={() => cancelBasicSignIn(h.id)}>
            Cancel
          </button>
        )}
        {!waiting &&
          h.authMethods.map((m) => (
            <button
              key={m.id}
              className={`btn-pill ${primary ? 'primary' : ''}`}
              title={(again ? m.name : m.description) ?? undefined}
              onClick={() => signIn(m.id)}
            >
              {again ? SWITCH : m.name}
            </button>
          ))}
        {!h.authMethods.length && h.login && (
          <button className={`btn-pill ${primary ? 'primary' : ''}`} onClick={() => signIn(null)}>
            {signedIn ? SWITCH : 'Sign in'}
          </button>
        )}
      </span>
    );
  };
  const keyForm = s.keyFor && <KeySignInForm h={h} methodId={s.keyFor} close={s.closeKey} />;
  const terminal = login && (
    <div className="basic-login-term">
      <button type="button" className="btn-pill basic-login-close" onClick={s.endLogin}>
        Close
      </button>
      <TermView
        tab={{ id: login.id, cwd: getState().home, title: login.title, command: login.command, env: login.env, signIn: true }}
        visible
        onExit={s.endLogin}
      />
    </div>
  );
  const confirm = s.asked && <LoginConfirm asked={s.asked} run={s.run} cancel={s.dismiss} />;
  const loginTerm = (terminal || keyForm || confirm) && (
    <>
      {confirm}
      {terminal}
      {keyForm}
    </>
  );
  // not part of loginTerm: that one stands in for the sign-in buttons, and a saved key is only said beside them
  const savedKey = !keyForm && <SavedKeyNote h={h} />;
  return { label, tone, desc, methods, waiting, signInButtons, loginTerm, savedKey, optional };
}
