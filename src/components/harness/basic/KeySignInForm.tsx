// The form an `env_var` sign-in asks its values in (flag acp.signInMethods): one field per variable, saved by main and never read back.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useState } from 'react';
import { envVarsOf } from '../../../../shared/acpEnvAuth.mjs';
// the namespace: a surface that stands in for this module with only what it calls (a test's) still loads the form
import * as basic from '../../../session/harness/acp';
import { openLink } from '../../../session/open';

export function KeySignInForm({ h, methodId, close }: { h: basic.BasicHarness; methodId: string; close: () => void }) {
  const asked = envVarsOf(h.authMethods.find((m) => m.id === methodId));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (!asked) return null;
  // nothing to type: the sign-in itself is asked for, with whatever the shell has set
  const ready = asked.vars.every((v) => v.optional || !!typed[v.name]?.trim());
  const save = async () => {
    if (!asked.vars.length) {
      // cannot reject: authenticateBasic says itself why the sign-in failed
      void basic.authenticateBasic(h, methodId);
      return close();
    }
    setBusy(true);
    setFailed(null);
    // cannot reject: saveBasicKey answers with the failure's words
    const error = await basic.saveBasicKey(h, methodId, typed);
    setBusy(false);
    if (error) setFailed(error);
    else close();
  };
  return (
    <form
      className="basic-key-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void save();
      }}
    >
      {asked.vars.map((v, i) => (
        <input
          key={v.name}
          className="settings-input"
          type={v.secret ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          autoFocus={i === 0}
          aria-label={v.label}
          placeholder={v.optional ? `${v.label} (optional)` : v.label}
          value={typed[v.name] ?? ''}
          onChange={(e) => setTyped({ ...typed, [v.name]: e.target.value })}
        />
      ))}
      {asked.needs && (
        <p className="login-hint">This sign-in needs {asked.needs.join(', ')}, which MoPilot doesn’t set. Set it in your shell.</p>
      )}
      <span className="hs-list">
        <button type="submit" className="btn-pill primary" disabled={!ready || busy}>
          {!asked.vars.length ? 'Sign in' : busy ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          className="btn-pill"
          onClick={() => {
            // one being tried is stopped, so nothing is saved behind a closed form
            // cannot reject: cancelBasicSignIn says itself when it fails
            if (busy) void basic.cancelBasicSignIn(h.id);
            close();
          }}
        >
          Cancel
        </button>
        {asked.link && (
          <button type="button" className="btn-pill" onClick={() => openLink(asked.link as string)}>
            Get a key
          </button>
        )}
        {/* signed out, nothing saved is in use: typing a new one replaces whatever is there */}
        {h.state !== 'signin' && (
          <button
            type="button"
            className="btn-pill"
            disabled={busy}
            onClick={() => {
              // cannot reject: forgetBasicKey says itself when it fails
              void basic.forgetBasicKey(h).then(close);
            }}
          >
            Remove saved key
          </button>
        )}
      </span>
      {failed && (
        <p className="login-hint" role="alert">
          {failed}
        </p>
      )}
    </form>
  );
}
