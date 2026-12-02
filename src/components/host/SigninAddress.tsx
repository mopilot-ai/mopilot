// The address field of a browser sign-in that finishes on the machine itself (agy's loopback redirect): one cause line and one field, in the sign-in's waiting state; what the machine said when it did not take the address shows under it, and the sign-in state decides done or failed.
import { useState } from 'react';
import { userError } from '../../../shared/userError.mjs';
import { SIGNIN_WORDS, callbackLine } from '../../../shared/host/signinWords.mjs';
import { native } from '../../lib/native';

export function SigninAddress({ machineId, machineName, harness }: { machineId: string; machineName: string; harness: string }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const send = async () => {
    const address = text.trim();
    if (!address || sending) return;
    setSending(true);
    setWhy(null);
    try {
      const answer = await native.host.signinAddress(machineId, harness, address);
      if (answer.accepted) setText('');
      else setWhy(answer.reason ?? SIGNIN_WORDS.ended);
    } catch (e) {
      setWhy(userError(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="host-signin-address"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="host-signin-line">{callbackLine(machineName)}</div>
      <div className="host-signin-form">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={SIGNIN_WORDS.addressField}
          aria-label={SIGNIN_WORDS.addressField}
          aria-invalid={why ? true : undefined}
        />
        <button type="submit" className="btn-pill" disabled={sending || !text.trim()}>
          {SIGNIN_WORDS.continue}
        </button>
      </div>
      {why && (
        <div className="host-signin-line" role="alert">
          {why}
        </div>
      )}
    </form>
  );
}
