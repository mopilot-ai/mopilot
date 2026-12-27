// Settings → General → "Prevent sleep": with a paired phone (the default), while agents work, or always (electron/app/alwaysOn.cjs).
// The switch "Keep this Mac awake" under Connections is the phone's own: the first choice does as that one says.
import { useEffect, useState } from 'react';
import { Row, Select } from './Controls';
import { native } from '../../../lib/native';
import type { AlwaysOnPrefs, AlwaysOnState } from '../../../lib/native/alwaysOn';
import { ignoring } from '../../../lib/ignored';
import { toastFailure } from '../../../store/core';

const OPTIONS: { value: AlwaysOnPrefs['awake']; label: string }[] = [
  { value: 'phone', label: 'With a paired phone' },
  { value: 'working', label: 'While agents work' },
  { value: 'always', label: 'Always' },
];

export function KeepAwakeRow() {
  const [state, setState] = useState<AlwaysOnState | null>(null);
  useEffect(() => {
    let live = true;
    void native.alwaysOn.get().then((s) => live && setState(s), ignoring('read the keep-awake setting'));
    const off = native.alwaysOn.onChanged((s) => live && setState(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  if (!state) return null;
  return (
    <Row title="Prevent sleep" desc="“While agents work” and “Always” also apply on battery.">
      <Select
        label="Prevent sleep"
        value={state.prefs.awake}
        options={OPTIONS}
        width={190}
        onChange={(awake) => void native.alwaysOn.set({ awake }).then(setState, toastFailure("Couldn't change the sleep setting"))}
      />
    </Row>
  );
}
