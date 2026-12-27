// Settings › Connections › Control other devices: the machines and saved SSH hosts where Host is; one row to sign in where only that is missing; the SSH hosts alone where Host does not exist.
import { useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { useFlag } from '../../../lib/flags';
import { userError } from '../../../lib/ignored';
import { useHostAccess, useHostAnswered } from '../../../lib/host';
import { isMoPilotKnown, useMoPilot } from '../../../lib/mopilot';
import { Group, Row } from './Controls';
import { HostMachines } from './HostMachines';
import { SshHosts } from './Connections';

export function OtherDevices() {
  const host = useHostAccess();
  const answered = useHostAnswered();
  const switchedOn = useFlag('host.enabled');
  const account = useMoPilot();
  if (host)
    return (
      <>
        <HostMachines />
        <SshHosts machines />
      </>
    );
  if (!answered || !isMoPilotKnown()) return null;
  // signed out, nobody can tell which saved addresses are machines: they wait for the sign-in
  if (switchedOn && !account.unavailable && !account.signedIn) return <SignInForMachines signingIn={account.signingIn} />;
  return <SshHosts />;
}

function SignInForMachines({ signingIn }: { signingIn: boolean }) {
  const [error, setError] = useState('');
  // a sign-in the person cancelled is no failure to report
  const cancelled = useRef(false);
  const signIn = async () => {
    cancelled.current = false;
    setError('');
    try {
      const out = await native.mopilot.signIn();
      if (!out.ok && out.error && !cancelled.current) setError(out.error);
    } catch (e) {
      setError(userError(e));
    }
  };
  const cancel = () => {
    cancelled.current = true;
    void native.mopilot.cancelSignIn();
  };
  return (
    <Group>
      <Row
        title="Your other computers"
        desc={
          signingIn ? 'Finish in your browser…' : error ? <span role="alert">{error}</span> : 'Sign in to MoPilot to run chats on them.'
        }
      >
        {signingIn ? (
          <button type="button" className="btn-pill soft" onClick={cancel}>
            Cancel
          </button>
        ) : (
          <button type="button" className="btn-pill primary" onClick={() => void signIn()}>
            Sign in
          </button>
        )}
      </Row>
    </Group>
  );
}
