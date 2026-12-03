// A By machine heading's Color submenu: gives the machine's connection a colour, or none, saved in the prefs every surface reads (shared/connectionColors.mjs).
import { MenuItem, SubMenu } from '../ui/Popover';
import { get, setPrefs, useStore } from '../../store/core';
import { CONNECTION_COLORS, type ConnectionColor, connectionColorOf, withConnectionColor } from '../../../shared/connectionColors.mjs';

const swatch = (color: ConnectionColor | null) => (
  <span className={`conn-color-dot ${color ? `conn-color-${color}` : 'none'}`} aria-hidden="true" />
);
const label = (color: ConnectionColor) => color[0].toUpperCase() + color.slice(1);

export function ConnectionColorMenu({ machineId }: { machineId: string }) {
  const current = useStore((s) => connectionColorOf(s.prefs, machineId));
  const pick = (color: ConnectionColor | null) =>
    setPrefs({ connectionColors: withConnectionColor(get().prefs.connectionColors, machineId, color) });
  return (
    <SubMenu icon={swatch(current)} label="Color">
      {[null, ...CONNECTION_COLORS].map((color) => (
        <MenuItem key={color ?? 'none'} icon={swatch(color)} checked={current === color} onSelect={() => pick(color)}>
          {color ? label(color) : 'None'}
        </MenuItem>
      ))}
    </SubMenu>
  );
}
