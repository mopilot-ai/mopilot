// Settings → General → Notifications: whether a mute also covers approvals and questions, and what is muted, each with Unmute.
import { Row, Toggle } from './Controls';
import { get, setPrefs, threadTitle, useStore } from '../../../store/core';
import { useHostMachines } from '../../../lib/hostMachines';
import { withMutedEntry, withMutedProject, type NotifyMuted } from '../../../../shared/notifyMute.mjs';

function MutedRow({ name, kind, without }: { name: string; kind: string; without: () => NotifyMuted }) {
  return (
    <Row title={name} desc={`${kind} · Muted`}>
      <button className="btn-pill" aria-label={`Unmute ${name}`} onClick={() => setPrefs({ notifyMuted: without() })}>
        Unmute
      </button>
    </Row>
  );
}

/** A muted chat under its title as it is now; the saved name is for one this Mac keeps no record of. */
function MutedChat({ id, saved }: { id: string; saved: string }) {
  const name = useStore((s) => (s.threads?.[id] ? threadTitle(s.threads[id]) : saved));
  return <MutedRow name={name} kind="Chat" without={() => withMutedEntry(get().prefs.notifyMuted, 'chats', id, null)} />;
}

export function NotificationMutes() {
  const muted = useStore((s) => s.prefs.notifyMuted);
  const saved = useStore((s) => s.savedProjects);
  const { machines } = useHostMachines();
  return (
    <>
      <Row title="Also mute approvals and questions" desc="Otherwise a muted chat still says when it needs you.">
        <Toggle
          label="Also mute approvals and questions"
          on={muted?.asks === true}
          onChange={(asks) => setPrefs({ notifyMuted: { ...get().prefs.notifyMuted, asks } })}
        />
      </Row>
      {Object.entries(muted?.chats ?? {}).map(([id, name]) => (
        <MutedChat key={id} id={id} saved={name} />
      ))}
      {(muted?.projects ?? []).map((p) => (
        <MutedRow
          key={`${p.ids.join()}:${p.folders.join()}`}
          name={saved.find((s) => p.ids.includes(s.id))?.name ?? p.name}
          kind="Project"
          without={() => withMutedProject(get().prefs.notifyMuted, p, false)}
        />
      ))}
      {Object.entries(muted?.machines ?? {}).map(([id, name]) => (
        <MutedRow
          key={id}
          name={machines.find((m) => m.id === id)?.name ?? name}
          kind="Machine"
          without={() => withMutedEntry(get().prefs.notifyMuted, 'machines', id, null)}
        />
      ))}
    </>
  );
}
