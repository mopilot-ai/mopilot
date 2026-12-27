// Every failure has a way forward: Retry where it can help, and for a signed-in account Sign out as the way out; an account whose credentials are refused is offered Sign out alone.
import { useState } from 'react';
import { Button } from './ui';

export function ErrorRecovery({
  failed,
  signedIn,
  busy,
  retry,
  signOut,
  preserveAccount = false,
}: {
  failed: boolean;
  signedIn: boolean;
  busy: boolean;
  retry?: () => void;
  signOut: () => void;
  preserveAccount?: boolean;
}) {
  const [asked, setAsked] = useState(false);
  if (!failed) return null;
  // refused credentials: only signing in again helps, so Retry would do nothing
  const retryable = !signedIn || preserveAccount;
  return (
    <>
      {retryable && retry && <Button title={busy ? 'Retrying…' : 'Retry'} disabled={busy} onPress={retry} />}
      {signedIn &&
        // asked once more, as in Settings: signing out takes this phone's computers, its drafts and what waits to be sent, and the button may stand right under Retry
        (asked ? (
          <>
            <Button secondary quietDanger title="Confirm sign out" disabled={busy} onPress={signOut} />
            <Button secondary title="Cancel" onPress={() => setAsked(false)} />
          </>
        ) : (
          <Button secondary quietDanger title="Sign out to sign in again" disabled={busy} onPress={() => setAsked(true)} />
        ))}
    </>
  );
}
