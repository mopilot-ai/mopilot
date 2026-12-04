// "Start now" under the card of a linked session waiting for its harness's usage (flag sessions.headroomHold) or for one of its parent's running slots (sessions.runningCap): the user's click starts it, and it doesn't wait for either again.
import { useState } from 'react';
import { native } from '../../lib/native';
import { errorText } from '../../lib/ignored';
import { toast } from '../../store/core';

export function StartNow({ chatId }: { chatId: string }) {
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await native.orchestration.child(chatId, 'startNow');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    // cannot reject: start says itself why it failed
    <button type="button" className="session-start-now" disabled={busy} onClick={() => void start()}>
      Start now
    </button>
  );
}
