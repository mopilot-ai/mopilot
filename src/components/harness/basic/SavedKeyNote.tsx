// Said under a harness whose saved key is set at every start (flag acp.signInMethods): it stands over any other sign-in, so it is never silent, and it is removed here.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useState } from 'react';
import { useEffectOn } from '../../../lib/effects';
// the namespace: a surface that stands in for this module with only what it calls (a test's) still loads this
import * as basic from '../../../session/harness/acp';

export function SavedKeyNote({ h }: { h: basic.BasicHarness }) {
  const [saved, setSaved] = useState(false);
  // main alone knows (none with the flag off): a harness that no longer lists a key sign-in may still be given one. A new
  // list (a check, a sign-in, another window) is when the answer may have changed
  useEffectOn([h], () => {
    let alive = true;
    // cannot reject: basicKeyInUse answers false when main does not answer
    void basic.basicKeyInUse?.(h.id).then((inUse) => alive && setSaved(inUse));
    return () => {
      alive = false;
    };
  });
  if (!saved) return null;
  return (
    <p className="login-hint basic-saved-key">
      A saved key is set ·{' '}
      <button
        type="button"
        className="link-btn"
        // cannot reject: forgetBasicKey says itself when it fails, and main is asked what is left
        onClick={() => void basic.forgetBasicKey(h).then(async () => setSaved(await basic.basicKeyInUse(h.id)))}
      >
        Remove
      </button>
    </p>
  );
}
