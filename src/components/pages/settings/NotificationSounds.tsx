// Settings → General → Notifications: the sound of "Needs you", "Finished" and "Failed", each with a play button.
import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { Row, Select } from './Controls';
import { native } from '../../../lib/native';
import { ignoring } from '../../../lib/ignored';
import { get, setPrefs, toastFailure, useStore } from '../../../store/core';
import { soundOf, type SoundChoice, type SoundKind } from '../../../../shared/notifySound.mjs';

const KINDS: { kind: SoundKind; title: string }[] = [
  { kind: 'needs', title: '“Needs you” sound' },
  { kind: 'done', title: '“Finished” sound' },
  { kind: 'failed', title: '“Failed” sound' },
];

function SoundRow({ kind, title, system }: { kind: SoundKind; title: string; system: string[] }) {
  const choice = useStore((s) => s.prefs.notifySounds?.[kind]);
  const sound = soundOf(choice);
  const value = sound.kind === 'file' ? 'file' : sound.kind === 'system' ? `system:${sound.name}` : sound.kind;
  const save = (next: SoundChoice | undefined) => setPrefs({ notifySounds: { ...get().prefs.notifySounds, [kind]: next } });
  const options = [
    { value: 'default', label: 'Default' },
    { value: 'none', label: 'None' },
    ...system.map((name) => ({ value: `system:${name}`, label: name })),
    ...(sound.kind === 'file' ? [{ value: 'file', label: sound.name }] : []),
    { value: 'pick', label: 'Choose file…' },
  ];
  return (
    <Row title={title}>
      <button
        className="icon-btn"
        aria-label={`Play the ${title}`}
        disabled={value === 'none'}
        onClick={() => void native.notifySound.play(choice ?? 'default').catch(toastFailure("Couldn't play the sound"))}
      >
        <Play size={15} />
      </button>
      <Select
        label={title}
        value={value}
        options={options}
        width={180}
        onChange={(next) => {
          if (next === 'pick') void native.notifySound.pick(kind).catch(toastFailure("Couldn't use that sound"));
          else if (next !== 'file') save(next === 'default' ? undefined : (next as SoundChoice));
        }}
      />
    </Row>
  );
}

export function NotificationSounds() {
  const [system, setSystem] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void native.notifySound.system().then((names) => live && setSystem(names ?? []), ignoring('list the notification sounds'));
    return () => {
      live = false;
    };
  }, []);
  return (
    <>
      {KINDS.map((k) => (
        <SoundRow key={k.kind} {...k} system={system} />
      ))}
    </>
  );
}
