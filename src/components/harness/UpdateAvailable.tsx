// The harness picker's quiet note that a harness has an update ("Update available: 2.1.302"): secondary text only,
// picking the harness still works. Said once per version: the opening that shows it, and no later one. Settings →
// All harnesses runs it.
import { useEffect, useState } from 'react';
import { useVersionOf } from '../../harness/harnessUpdates';
import { setPrefs, useStore } from '../../store/core';

export function UpdateAvailable({ kind }: { kind: string }) {
  const v = useVersionOf(kind);
  const off = useStore((s) => s.prefs.agentUpdates?.[kind] === 'off');
  // what had been said when this opening began
  const [said] = useState(() => useStore.getState().prefs.agentUpdateSeen?.[kind]);
  const version = v?.updatable && v.state === 'idle' && !off && v.latest !== said ? v.latest : null;
  useEffect(() => {
    if (version) setPrefs({ agentUpdateSeen: { ...useStore.getState().prefs.agentUpdateSeen, [kind]: version } });
  }, [kind, version]);
  return version ? <span className="menu-desc hp-update">Update available: {version}</span> : null;
}
