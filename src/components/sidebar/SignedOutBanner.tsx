// The sidebar's word that MoPilot signed this computer out by itself, with the way back in: stays until they sign in or dismiss it.
import { UserX } from '../ui/icons';
import { useMoPilot } from '../../lib/mopilot';
import { native } from '../../lib/native';
import { toast, toastFailure } from '../../store/core';
import { SideBanner } from './SideBanner';

const WHY = {
  ended: 'Your session ended.',
  disabled: 'This account is disabled.',
  unreadable: 'The saved sign-in could not be read.',
};

export function SignedOutBanner() {
  const { signedOut, signingIn } = useMoPilot();
  if (!signedOut) return null;
  const signIn = () =>
    native.mopilot.signIn().then((r) => {
      if (!r.ok && r.error) toast(r.error, 'error');
    }, toastFailure("Couldn't sign in to MoPilot"));
  return (
    <SideBanner
      tone="warn"
      icon={<UserX size={16} />}
      title="Signed out of MoPilot"
      detail={signingIn ? 'Finish signing in in your browser.' : `${WHY[signedOut]} Phone access is off.`}
      testId="signed-out-banner"
    >
      {signingIn ? (
        <button className="btn sm" onClick={() => native.mopilot.cancelSignIn().catch(toastFailure("Couldn't cancel the sign-in"))}>
          Cancel
        </button>
      ) : (
        <>
          <button className="btn sm" onClick={() => native.mopilot.signOut().catch(toastFailure("Couldn't dismiss"))}>
            Dismiss
          </button>
          <button className="btn primary sm" onClick={signIn}>
            Sign in
          </button>
        </>
      )}
    </SideBanner>
  );
}
