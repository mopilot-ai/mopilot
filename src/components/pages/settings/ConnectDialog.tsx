// Settings → Connectors → Apps: the one dialog every service is connected in, the Connect and Disconnect buttons of its rows, and the row of a service that could not be read.
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../../ui/Modal';
import { ConfirmDialog } from '../../plugins/ConfirmDialog';
import { WebLink } from '../../ui/WebLink';
import { isEnter } from '../../../lib/focus';
import { errorText } from '../../../lib/ignored';
import { toast } from '../../../store/core';
import { Row } from './Controls';

export interface ConnectField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  optional?: boolean;
}

export interface ConnectSpec {
  /** the service's name, as its row says it */
  name: string;
  /** the fields to show for what is typed so far */
  fields: (values: Record<string, string>) => ConnectField[];
  /** what a person must choose for the token, under the last field */
  help?: string;
  /** the service's own page where a token is made, or null while it can't be told yet */
  link: (values: Record<string, string>) => string | null;
  /** every shown field trimmed, a hidden or untouched one empty */
  connect: (values: (key: string) => string) => Promise<{ ok: true; name?: string | null } | { ok: false; error: string }>;
}

function ConnectDialog({ spec, onClose, onConnected }: { spec: ConnectSpec; onClose: () => void; onConnected: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fields = spec.fields(values);
  const value = (key: string) => (fields.some((f) => f.key === key) ? (values[key] ?? '').trim() : '');
  const ready = fields.every((f) => f.optional || value(f.key));
  const link = spec.link(values);
  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      const r = await spec.connect(value);
      if (!r.ok) return setError(r.error);
      onClose();
      onConnected();
      toast(r.name ? `Connected to ${spec.name} as ${r.name}` : `Connected to ${spec.name}`, 'success');
    } catch (e) {
      setError(`Couldn’t connect ${spec.name}: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  // it stays while main checks the token, so a refusal is never lost
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal title={`Connect ${spec.name}`} onClose={close}>
      {fields.map((f, i) => (
        <label key={f.key} className="form-field connect-field">
          {f.optional ? `${f.label} (optional)` : f.label}
          <input
            className="text-input"
            type={f.secret ? 'password' : 'text'}
            aria-label={f.label}
            placeholder={f.placeholder}
            autoComplete="off"
            autoFocus={i === 0}
            value={values[f.key] ?? ''}
            onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
            onKeyDown={(e) => isEnter(e) && void submit()}
          />
        </label>
      ))}
      {spec.help && <div className="mcp-hint">{spec.help}</div>}
      {link && (
        <WebLink href={link} className="connect-link">
          Create a token
        </WebLink>
      )}
      {error && (
        <div className="mcp-hint warn" role="alert">
          {error}
        </div>
      )}
      <div className="mcp-actions">
        <button className="btn sm" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="btn primary sm" disabled={busy || !ready} onClick={() => void submit()}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </Modal>
  );
}

// the dialogs open on the body: inside the settings page, Escape would also leave Settings
export function ConnectButton({ spec, onConnected }: { spec: ConnectSpec; onConnected: () => void }) {
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  // the dialog takes the keyboard with it when it goes: hand it back to the row
  const close = () => {
    setOpen(false);
    own.current?.focus();
  };
  return (
    <>
      <button ref={own} className="btn-pill soft" aria-label={`Connect ${spec.name}`} onClick={() => setOpen(true)}>
        Connect
      </button>
      {open && createPortal(<ConnectDialog spec={spec} onClose={close} onConnected={onConnected} />, document.body)}
    </>
  );
}

/** Asks first: the token has to be typed again. */
export function DisconnectButton({ name, onDisconnect }: { name: string; onDisconnect: () => void }) {
  const [asking, setAsking] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  const close = () => {
    setAsking(false);
    own.current?.focus();
  };
  return (
    <>
      <button ref={own} className="btn-pill soft" aria-label={`Disconnect ${name}`} onClick={() => setAsking(true)}>
        Disconnect
      </button>
      {asking &&
        createPortal(
          <ConfirmDialog
            title={`Disconnect ${name}?`}
            detail="To connect it again, you enter its token again."
            action="Disconnect"
            focusCancel
            onClose={close}
            onConfirm={() => {
              close();
              onDisconnect();
            }}
          />,
          document.body,
        )}
    </>
  );
}

/** A service that could not be read keeps its place, says why and offers the read again. */
export function UnreadRow({ title, error, onRetry }: { title: string; error: string; onRetry: () => void }) {
  return (
    <Row title={title} desc={<span role="alert">{`Couldn’t read this connection: ${error}`}</span>}>
      <button className="btn-pill soft" aria-label={`Try again: ${title}`} onClick={onRetry}>
        Try again
      </button>
    </Row>
  );
}
