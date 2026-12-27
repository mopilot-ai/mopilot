// Settings → Quick Chat.

import { useEffect, useState } from 'react';
import { Group, Row, Toggle } from './Controls';
import { shortcutLabel } from '../../../lib/platform';
import { useStore, setPrefs, toast } from '../../../store/core';
import { native } from '../../../lib/native';
import { ignoring } from '../../../lib/ignored';

/* ------------------------------------------------------------------ */
/* Mini                                                                */
/* ------------------------------------------------------------------ */
export function MiniSettings() {
  const prefs = useStore((s) => s.prefs);
  const on = prefs.miniShortcut;
  const [taken, setTaken] = useState(false);
  // Turned on does not mean registered: another app can own the keys at launch. Asking again also takes them back once freed.
  useEffect(() => {
    if (!on) return setTaken(false);
    native.win.miniShortcut(true).then((registered) => setTaken(registered === false), ignoring('register the Quick Chat shortcut'));
  }, [on]);
  const keys = shortcutLabel('⌥Space');
  return (
    <Group>
      <Row title="Quick Chat shortcut" desc={taken ? `${keys} is used by another app` : keys}>
        <button className="btn-pill soft" onClick={() => native.win.mini()}>
          Open
        </button>
        <Toggle
          on={on}
          onChange={async (v) => {
            const registered = await native.win.miniShortcut(v);
            if (registered === false && v) return toast(`${keys} is already in use`, 'error');
            setPrefs({ miniShortcut: v });
          }}
        />
      </Row>
    </Group>
  );
}
