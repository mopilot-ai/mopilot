// Execution location glyphs for sessions and projects, tinted with the connection's colour.
import { hostLocationKind, type HostLocationKind } from '../../lib/hostLocation';
import type { HostMachineRow } from '../../lib/hostMachines';
import { onMachineHint } from '../../lib/machineFolder';
import { useStore } from '../../store/core';
import { type ConnectionColor, connectionColorOf } from '../../../shared/connectionColors.mjs';
import { Cloud, Laptop, Layers, Monitor, SquareTerminal } from './icons';

const ICONS = { background: Laptop, cloud: Cloud, mixed: Layers, remote: Monitor, ssh: SquareTerminal };

export function HostMark({ id, name = id, cloud, size }: { id: string; name?: string; cloud?: HostMachineRow['cloud']; size?: number }) {
  const color = useStore((s) => connectionColorOf(s.prefs, id));
  return <LocationMark kind={hostLocationKind(id, cloud)} label={onMachineHint(name)} size={size} color={color} />;
}

export function LocationMark({
  kind,
  label,
  size = 14,
  color,
}: {
  kind: HostLocationKind | 'mixed';
  label?: string;
  size?: number;
  /** the connection's colour, when the person gave it one */
  color?: ConnectionColor | null;
}) {
  const Icon = ICONS[kind];
  return (
    <span
      className={color ? `host-mark conn-color-${color}` : 'host-mark'}
      role={label === undefined ? undefined : 'img'}
      aria-label={label}
      title={label}
    >
      <Icon aria-hidden="true" size={size} strokeWidth={1.7} />
    </span>
  );
}
