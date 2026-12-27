// The question before something that cuts a device off: what it does to the device and to a session that is open now, then the one action. Shared by Allow connections (off), Revoke access for a phone and for a ChatGPT device.
import { useId } from 'react';
import { useFocusBack } from './useFocusBack';
import { imeComposing } from '../../../lib/focus';

export function ConsequenceConfirm({
  title,
  lines,
  action,
  cancel = 'Cancel',
  harmless,
  onConfirm,
  onCancel,
}: {
  title: string;
  lines: readonly string[];
  action: string;
  cancel?: string;
  /** nothing is lost by the action: it does not look dangerous */
  harmless?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const label = useId();
  const detail = useId();
  useFocusBack();
  return (
    <div
      className="sketch-backdrop"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || imeComposing(e)) return;
        // this question's Escape, not the Settings page's
        e.stopPropagation();
        onCancel();
      }}
    >
      <div className="dialog acct-dialog" role="alertdialog" aria-labelledby={label} aria-describedby={detail}>
        <div className="dialog-head">
          <span id={label}>{title}</span>
        </div>
        <div id={detail} className="acct-dialog-hint">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <div className="acct-dialog-actions">
          <button className="btn sm" autoFocus onClick={onCancel}>
            {cancel}
          </button>
          <span style={{ flex: 1 }} />
          <button className={`btn ${harmless ? 'primary' : 'danger'} sm`} onClick={onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}
