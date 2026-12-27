// Settings → General: the switch for the macOS Quick Actions (Ask, New Chat Here in Finder, Send to MoPilot in the Services menu).

import { useEffect, useState } from 'react';
import { Row, Toggle } from './Controls';
import { native } from '../../../lib/native';
import { toastFailure } from '../../../store/core';
import type { QuickActionsStatus } from '../../../lib/native/contracts/quickActions';

/** Off until the user turns it on; not drawn where the actions can't be installed. */
export function QuickActionsRow() {
  const [status, setStatus] = useState<QuickActionsStatus | null>(null);
  useEffect(() => {
    let live = true;
    native.app.quickActions.status().then(
      (s) => live && setStatus(s),
      (e) => live && toastFailure("Couldn't read Quick Actions")(e),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!status || status.state === 'unavailable') return null;
  return (
    <Row
      title="Quick Actions"
      desc={
        status.state === 'stale'
          ? 'Out of date. Turn off and on to update.'
          : 'Ask, send files or start a chat from the Services menu and Finder.'
      }
    >
      <Toggle
        on={status.state !== 'off'}
        label="Quick Actions"
        onChange={(on) => native.app.quickActions.set(on).then(setStatus, toastFailure("Couldn't change Quick Actions"))}
      />
    </Row>
  );
}
