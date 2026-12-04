// A connection's colour: one swatch per token of shared/connectionColors.mjs and None.
import { CONNECTION_COLORS, type ConnectionColor } from '../../../../shared/connectionColors.mjs';

const name = (c: ConnectionColor) => `${c[0].toUpperCase()}${c.slice(1)}`;

export function ColorSwatches({
  value,
  onChange,
  disabled,
}: {
  value: ConnectionColor | null;
  onChange: (next: ConnectionColor | null) => void;
  disabled?: boolean;
}) {
  return (
    <div className="conn-swatches" role="radiogroup" aria-label="Colour">
      {[null, ...CONNECTION_COLORS].map((c) => (
        <button
          key={c ?? 'none'}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c ? name(c) : 'No colour'}
          title={c ? name(c) : 'No colour'}
          disabled={disabled}
          className={`conn-swatch ${c ? `conn-color-${c}` : 'none'} ${value === c ? 'on' : ''}`}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}
