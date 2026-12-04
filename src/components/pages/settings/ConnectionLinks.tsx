// Applies a mopilot://settings/connections… link (src/lib/connectionLink.ts) in this window: opens the tab it is about and fills in Add a machine or the pairing code, never confirming either. Mounted once, beside the Add a machine sheet (AddMachineDialog).
import { useEffect, useState } from 'react';
import { takeConnectionLink, useConnectionLink } from '../../../lib/connectionLink';
import { connectionsRoute } from '../../../lib/connectionsRoute';
import { addHeld, openLinkedAdd } from '../../../lib/addMachine';
import { useHostAccess, useHostAnswered } from '../../../lib/host';
import { useFlag } from '../../../lib/flags';
import { navigate } from '../../../store/panes';
import { toast } from '../../../store/core';
import type { ConnectionLink } from '../../../../shared/connectionLink.mjs';
import { AddByCodeDialog } from './AddByCodeDialog';

export const BAD_LINK = 'That link isn’t valid';
export const NO_MACHINES = 'Sign in to MoPilot, then open the link again';
export const NO_CODE_PAIRING = 'Pairing by code isn’t available yet';
export const BUSY = 'Finish what’s open, then open the link again';

type CodeLink = Extract<ConnectionLink, { kind: 'code' }>;

export function ConnectionLinks() {
  const link = useConnectionLink();
  const allowed = useHostAccess();
  const answered = useHostAnswered();
  const codePair = useFlag('host.codePair');
  const [code, setCode] = useState<CodeLink | null>(null);
  useEffect(() => {
    // a link that started the app waits until main has said whether Host exists
    if (!link || (!answered && link.kind !== 'invalid' && link.kind !== 'tab')) return;
    takeConnectionLink();
    // never touches a dialog on screen or an add at work, anywhere: moving to Settings would unmount the composer's sheet, a cloud machine being made or a pairing
    if (addHeld() || document.querySelector('.sketch-backdrop')) return toast(BUSY, 'error');
    if (link.kind === 'invalid') {
      navigate(connectionsRoute('this-mac'));
      return toast(BAD_LINK, 'error');
    }
    if (link.kind === 'tab') return navigate(connectionsRoute(link.tab));
    if (!allowed) {
      navigate(connectionsRoute('this-mac'));
      return toast(NO_MACHINES, 'error');
    }
    navigate(connectionsRoute('other'));
    if (link.kind === 'ssh') return openLinkedAdd(link);
    if (!codePair) return toast(NO_CODE_PAIRING, 'error');
    setCode(link);
  }, [link, answered, allowed, codePair]);
  if (!code || !allowed) return null;
  return <AddByCodeDialog link={code} onClose={() => setCode(null)} />;
}
