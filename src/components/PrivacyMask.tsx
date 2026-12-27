// Runs the grey bars over private details in this window while the setting is on (src/lib/privacy/engine.ts).
import { useEffect } from 'react';
import { useStore } from '../store/core';
import { useMoPilot } from '../lib/mopilot';
import { privateNames, setShownNames } from '../session/privateNames';
import { startPrivacyMask } from '../lib/privacy/engine';
import { HIDDEN_COPY_STATUS } from '../session/hiddenCopy';
import { native } from '../lib/native';
import { noteIgnored } from '../lib/ignored';

function Masking() {
  const mopilot = useMoPilot();
  // one string, so the page is read again only when a name changed
  const names = useStore((s) => privateNames(s, mopilot).join('\n'));
  useEffect(() => {
    const list = names.split('\n').filter(Boolean);
    setShownNames(list);
    // main writes notifications and the menu-bar list, so it is told whose names to hide there
    native.prefs.privateNames(list).catch((e) => noteIgnored('give main the names to hide', e));
    return startPrivacyMask(document, list);
  }, [names]);
  // there before any button asks, so that its asking is announced
  return <span id={HIDDEN_COPY_STATUS} className="sr-only" role="status" />;
}

/** Off costs nothing: nothing is mounted. */
export function PrivacyMask() {
  return useStore((s) => s.prefs.hidePrivateDetails) ? <Masking /> : null;
}
