// The masked field a secret is typed or pasted into (the "Add a secret" dialog and the request_secret card). A value of several
// lines, such as a private key, is kept whole and shown as dots and its number of lines: a password input drops line breaks. The line
// under it says whether MoPilot will hide the value in what agents print.
import { useId, useRef, type ClipboardEvent, type DragEvent } from 'react';
import { canHide, wholeSecret } from '../../../shared/secretShape.mjs';
import { isEnter } from '../../lib/focus';

interface Props {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
}

export function SecretField({ label, placeholder, value, onChange, onEnter }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const lines = value.split('\n').length - 1;
  const take = (e: ClipboardEvent | DragEvent, data: DataTransfer) => {
    const whole = wholeSecret(data.getData('text'));
    // one line goes in where the caret is, as in any field
    if (!whole.includes('\n')) return;
    e.preventDefault();
    onChange(whole);
  };
  return (
    <div>
      <div className="secret-box">
        <input
          ref={input}
          className="secret-field"
          type={lines ? 'text' : 'password'}
          readOnly={lines > 0}
          aria-label={label}
          aria-describedby={hint}
          placeholder={placeholder}
          value={lines ? `•••••• ${lines} lines` : value}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => take(e, e.clipboardData)}
          onDrop={(e) => take(e, e.dataTransfer)}
          onKeyDown={(e) => {
            if (isEnter(e)) onEnter();
          }}
        />
        {lines > 0 && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              onChange('');
              (input.current as HTMLInputElement).focus();
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div id={hint} className="secret-hint">
        {value && !canHide(value) ? 'Too short or common to hide in output.' : 'The agent only gets a file. Output shows dots.'}
      </div>
    </div>
  );
}
