// An installed harness's sign-in, in the card it was installed from: its choices, the wait for the browser, a terminal login.
import { SignInWaiting } from '../accounts/SignInWaiting';
import { SIGNIN_WAITING, cancelBasicSignIn, type BasicHarness } from '../../session/harness/acp';
import { useBasicHarness } from './basic/useBasicHarness';

export function InstallSignIn({ h }: { h: BasicHarness }) {
  const v = useBasicHarness(h);
  return (
    <div className="install-signin">
      {v.waiting && <SignInWaiting text={SIGNIN_WAITING} onCancel={() => cancelBasicSignIn(h.id)} />}
      {!v.waiting && !v.loginTerm && v.methods && v.signInButtons(true)}
      {v.loginTerm}
      {v.savedKey}
    </div>
  );
}
