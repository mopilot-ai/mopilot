// Settings › Connections, split by direction like the reference's page: Control this Mac (who may control it) and Control other devices (the machines this Mac controls, and its saved SSH hosts). The tab is the settings route's own tab, so a link can open one; a missing or unknown tab is the first.
import { useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import { useFlag } from '../../../lib/flags';
import { ignoring } from '../../../lib/ignored';
import { useHostAnswered } from '../../../lib/host';
import { usePhoneEntry } from '../../../lib/phoneEntry';
import { CONNECTION_TABS, connectionsRoute, tabNamed } from '../../../lib/connectionsRoute';
import { navigate } from '../../../store/panes';
import { MobileRemote } from './MobileRemote';
import { MobileRemoteAlwaysOn } from './MobileRemoteAlwaysOn';
import { OtherDevices } from './OtherDevices';

/** How long the strip waits for main's answer on Host before it shows what it has. */
const HOST_WAIT_MS = 3000;

/** True once `ms` have passed since the first render. */
function useWaited(ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDone(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return done;
}

/** The tab strip and the one tab's page; `tab` is the settings route's tab. */
export function ConnectionsTabs({ tab: raw }: { tab: string | undefined }) {
  // main's answers on Host and on phones, or the end of the wait for them: a read that never comes back does not hold the strip for ever
  const hostAnswered = useHostAnswered();
  const phones = usePhoneEntry();
  const waited = useWaited(HOST_WAIT_MS);
  const answered = (hostAnswered && phones.answered) || waited;
  // Control this Mac goes only where main says there are no phones (switched off, or no MoPilot service in this build)
  const tabs = CONNECTION_TABS.filter((t) => t.id !== 'this-mac' || !phones.off);
  // until the answer is known the route's own tab shows (a link to Control other devices opens it at once); after it, one that does not exist falls back to the first
  const tab = (answered ? tabs : CONNECTION_TABS).find((t) => t.id === tabNamed(raw))?.id ?? tabs[0].id;
  return (
    <>
      {/* the strip keeps its place while main has not answered and shows no tab then: it never shows a tab and takes it away. One tab is no strip */}
      {(!answered || tabs.length > 1) && (
        <div className="conn-tabs" role="tablist" aria-label="Connections">
          {answered &&
            tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`ps-tab ${tab === t.id ? 'on' : ''}`}
                onClick={() => navigate(connectionsRoute(t.id))}
              >
                {t.label}
              </button>
            ))}
        </div>
      )}
      {tab === 'this-mac' && <ControlThisMac />}
      {tab === 'other' && <OtherDevices />}
    </>
  );
}

/** Control this Mac: the devices that may control it through MoPilot, then Other settings. */
function ControlThisMac() {
  const weakKey = useWeakApprovalKey();
  return (
    <>
      <MobileRemote weakKey={weakKey} />
      <MobileRemoteAlwaysOn />
    </>
  );
}

/** Whether this Mac's own approval key for pairing by code is in software (status.approval.weak), read once while pairing by code is on. */
function useWeakApprovalKey(): boolean {
  const on = useFlag('host.codePair');
  const [weak, setWeak] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    Promise.resolve()
      .then(() => native.codePair.status())
      .then((s) => live && setWeak(s.approval.weak === true), ignoring('read whether this Mac’s approval key is weak'));
    return () => {
      live = false;
    };
  }, [on]);
  return on && weak;
}
