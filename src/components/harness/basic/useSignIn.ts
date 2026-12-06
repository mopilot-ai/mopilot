// A basic harness's sign-in as one row or page runs it: an ACP method (the harness opens the browser, the row waits and
// says how it failed), or its terminal login run right there and checked again when it exits.
import { useState } from 'react';
import { envVarsOf } from '../../../../shared/acpEnvAuth.mjs';
import { isEnabled } from '../../../lib/flags';
import { toast, useStore } from '../../../store/core';
import { dispatchLogin } from '../../../harness/acpLogin';
import {
  authenticateBasic,
  loginCommand,
  recheckBasic,
  terminalLogin,
  type BasicHarness,
  type LoginTerminal,
} from '../../../session/harness/acp';

export type SignIn = ReturnType<typeof useSignIn>;

export function useSignIn(h: BasicHarness) {
  const [login, setLogin] = useState<(LoginTerminal & { id: string }) | null>(null);
  // the last ACP sign-in's failure, in one line, until the next try
  const [failed, setFailed] = useState<string | null>(null);
  // an ACP sign-in, started here or in another window, waits on the harness's own login
  const waiting = useStore((s) => !!s.basicSignIns[h.id]);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  // a terminal sign-in the agent chose the arguments of waits here for Run: its method, so what is shown (and run) is
  // read from the harness as it is now (a repair, an update or another path changes it)
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const pending = askedFor === null ? null : loginCommand(h, askedFor);
  const asked = pending?.command && pending.confirm ? pending : null;
  const open = (t: LoginTerminal) => setLogin({ id: `login-${h.id}-${crypto.randomUUID()}`, ...t });
  const start = (decision: ReturnType<typeof loginCommand>, methodId: string | null) => {
    setFailed(null);
    setAskedFor(null);
    // an `env_var` method asks for its values here instead of authenticating at once (flag acp.signInMethods, read only
    // for such a method)
    if (methodId && envVarsOf(h.authMethods.find((m) => m.id === methodId)) && isEnabled('acp.signInMethods')) return setKeyFor(methodId);
    dispatchLogin(decision, {
      terminal: (t) => (t.confirm ? setAskedFor(methodId) : open(t)),
      // cannot reject: authenticateBasic says itself why the sign-in failed
      authenticate: () => {
        if (!methodId) return;
        // one with a named primary method says a failure in its row; the others toast it
        if (h.signIn) void authenticateBasic(h, methodId, { quiet: true }).then(setFailed);
        else void authenticateBasic(h, methodId);
      },
      unavailable: (reason) => toast(reason, 'error'),
    });
  };
  return {
    login,
    asked,
    run: () => {
      if (asked) open(asked);
      setAskedFor(null);
    },
    dismiss: () => setAskedFor(null),
    failed,
    /** the auth method whose values are being typed, or null */
    keyFor,
    closeKey: () => setKeyFor(null),
    waiting,
    /** sign in with an auth method (null: the quirks' terminal login of a harness with no methods) */
    signIn: (methodId: string | null) => start(loginCommand(h, methodId), methodId),
    /** the harness's own terminal login, for when its browser sign-in doesn't work */
    signInInTerminal: () => start(terminalLogin(h), null),
    /** the terminal login ended: it is checked again */
    endLogin: () => {
      setLogin(null);
      // cannot reject: recheckBasic says itself when the check fails
      void recheckBasic(h.id);
    },
  };
}
