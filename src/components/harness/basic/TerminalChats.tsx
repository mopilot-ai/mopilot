// Settings → opencode or Antigravity → Overview: the chats started in the agent's own terminal that no MoPilot chat holds yet,
// each with an Add that puts it in the sidebar with its messages (electron/harness/acp/adopt.cjs). Read only: nothing of the agent
// is started or changed.
import { useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { relativeTime } from '../../../lib/format';
import { toast } from '../../../store/core';
import { navigate } from '../../../store/panes';
import { loadAcpThreads } from '../../../session/harness/acp';
import { Group, Row } from '../../pages/Settings';

/** The harnesses whose terminal chats can be added (main refuses any other). */
export const ADOPTABLE = new Set(['opencode', 'antigravity']);

type Session = { id: string; title: string | null; cwd: string | null; updatedAt: number };

export function TerminalChats({ harness }: { harness: string }) {
  const [list, setList] = useState<Session[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    native.acp
      .nativeList(harness)
      .then((l) => live && setList(l))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [harness]);
  if (!list.length) return null;
  async function add(s: Session) {
    setBusy(s.id);
    try {
      const r = await native.acp.adopt(harness, s.id);
      if ('error' in r) return void toast(`Couldn't add it: ${r.error}`, 'error');
      await loadAcpThreads();
      setList((l) => l.filter((x) => x.id !== s.id));
      toast('Added to your chats', 'info', { action: { label: 'Open', run: () => navigate({ name: 'thread', id: r.key }) } });
    } catch (e) {
      toast(`Couldn't add it: ${errorText(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  }
  return (
    <Group title="Terminal chats">
      {list.slice(0, 8).map((s) => (
        <Row
          key={s.id}
          title={s.title ?? 'Untitled chat'}
          desc={[s.cwd?.split('/').filter(Boolean).pop(), s.updatedAt ? relativeTime(s.updatedAt / 1000) : null]
            .filter(Boolean)
            .join(' · ')}
        >
          <button type="button" className="btn-pill" disabled={busy !== null} onClick={() => void add(s)}>
            Add
          </button>
        </Row>
      ))}
    </Group>
  );
}
