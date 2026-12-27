// The button of a settings row that needs the MoPilot account: Sign in, or Cancel while the browser has the sign-in.
import { native } from '../../../lib/native';
import { useMoPilot } from '../../../lib/mopilot';
import { toast } from '../../../store/core';

export function MoPilotSignInButton() {
  const { signingIn } = useMoPilot();
  const signIn = () =>
    native.mopilot.signIn().then((r) => {
      if (r.ok) toast('Signed in to MoPilot', 'success');
      else if (r.error) toast(r.error, 'error');
    });
  return signingIn ? (
    <button className="btn-pill" onClick={() => native.mopilot.cancelSignIn()}>
      Cancel
    </button>
  ) : (
    <button className="btn primary sm" onClick={signIn}>
      Sign in
    </button>
  );
}
