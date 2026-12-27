// The SSH options under an address field: port, identity file (empty: none, this Mac's own ssh setup) and the connection's colour; closed until asked for, open when something is filled in.
import { useState } from 'react';
import { isEnter } from '../../../lib/focus';
import type { SshOptions } from './sshOptions';
import { ColorSwatches } from './ColorSwatches';

export function SshOptionsFields({
  value,
  onChange,
  onEnter,
  disabled,
}: {
  value: SshOptions;
  onChange: (next: SshOptions) => void;
  onEnter: () => void;
  disabled?: boolean;
}) {
  const [asked, setAsked] = useState(false);
  const open = asked || !!(value.port || value.identity || value.color || value.forgetIdentity);
  if (!open)
    return (
      <button type="button" className="link-btn ssh-options-open" onClick={() => setAsked(true)}>
        Port, identity file, color
      </button>
    );
  const field = (key: 'port' | 'identity', label: string, placeholder: string) => (
    <label className="ssh-option">
      <span>{label}</span>
      <input
        className="text-input slim"
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        inputMode={key === 'port' ? 'numeric' : undefined}
        readOnly={disabled}
        value={value[key]}
        onChange={(e) =>
          onChange({ ...value, [key]: e.target.value, ...(key === 'identity' && { forgetIdentity: !e.target.value.trim() }) })
        }
        onKeyDown={(e) => {
          if (!isEnter(e) || disabled) return;
          e.preventDefault();
          onEnter();
        }}
      />
    </label>
  );
  return (
    <div className="ssh-options">
      {field('port', 'Port', '22')}
      {field('identity', 'Identity file', 'None')}
      <div className="ssh-option">
        <span>Color</span>
        <ColorSwatches value={value.color} onChange={(color) => onChange({ ...value, color })} disabled={disabled} />
      </div>
    </div>
  );
}
