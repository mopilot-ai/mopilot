// Under an agent's Version row: whether its command-line tool updates by itself, is only noted, or is left alone.
import { Row, Select } from '../pages/settings/Controls';
import { setPrefs, useStore } from '../../store/core';
import type { HarnessVersionInfo } from '../../harness/harnessUpdates';

type Mode = 'auto' | 'remind' | 'off';

export function AgentUpdatesRow({ kind, label, info }: { kind: string; label: string; info: HarnessVersionInfo }) {
  const modes = useStore((s) => s.prefs.agentUpdates);
  const mode: Mode = modes?.[kind] ?? 'remind';
  const choose = (next: Mode) => {
    const { [kind]: _was, ...rest } = modes ?? {};
    setPrefs({ agentUpdates: next === 'remind' ? rest : { ...rest, [kind]: next } });
  };
  const desc = {
    auto: info.blockedReason ? "MoPilot can't update this install by itself" : 'Installs while none of its chats is running',
    remind: 'Shows a note when a new version is out',
    off: 'No note about new versions',
  }[mode];
  return (
    <Row title="New versions" desc={desc}>
      <Select<Mode>
        label={`New versions of ${label}`}
        value={mode}
        options={[
          { value: 'auto', label: 'Update by itself' },
          { value: 'remind', label: 'Remind me' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={choose}
      />
    </Row>
  );
}
