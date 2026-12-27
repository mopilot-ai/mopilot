// Settings → Claude Code → Advanced: compacting a long chat that sits idle before Claude's prompt cache runs out. Off until turned on, since it spends usage while the user is away (main: electron/session/idleCompaction.cjs).
import { idleCompactEnabled } from '../../../../shared/cacheIdle.mjs';
import { setPrefs, useStore } from '../../../store/core';
import { Row, Toggle } from '../../pages/Settings';

export function IdleCompactRow() {
  const on = useStore((s) => idleCompactEnabled(s.prefs));
  return (
    <Row
      title="Compact long idle chats before their cache expires"
      desc="Spends a little usage while you are away, for chats over 150k tokens."
    >
      <Toggle on={on} onChange={(v) => setPrefs({ compactIdleChats: v })} />
    </Row>
  );
}
