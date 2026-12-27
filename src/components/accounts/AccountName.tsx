// An account row's name, and the same name as a field when the user renames it from the row's menu. Enter or leaving the field saves and the field stays open, with the words, until main has saved them; if it cannot, they are still there. Escape keeps the old name, an empty name takes the account's own back.
import { useRef, useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import { cancelOnEscape, isEnter } from '../../lib/focus';
import { MAX_ACCOUNT_NAME } from '../../../shared/accountMeta.mjs';

export function AccountName({
  name,
  own,
  editing,
  onSave,
  onClose,
}: {
  /** what the row shows now */
  name: string;
  /** what it is called without the user's name: the field starts empty-able, so clearing it is possible */
  own: boolean;
  editing: boolean;
  /** resolves once the name is saved, rejects when it could not be (the caller says so) */
  onSave: (name: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(own ? '' : name);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffectOn([editing], () => {
    if (!editing) return;
    saving.current = false;
    setDraft(own ? '' : name);
    input.current?.focus();
    input.current?.select();
  });
  if (!editing) return <span className="acct-email">{name}</span>;
  const save = () => {
    // Enter then the blur it causes must not save twice, nor a blur while a save is on its way
    if (saving.current) return;
    if (draft.trim() === (own ? '' : name)) return onClose();
    saving.current = true;
    onSave(draft).then(
      () => onClose(),
      () => {
        // refused: the words stay where they were typed
        saving.current = false;
        input.current?.focus();
      },
    );
  };
  return (
    <input
      ref={input}
      className="acct-name-input"
      aria-label="Account name"
      placeholder={name}
      maxLength={MAX_ACCOUNT_NAME}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (isEnter(e)) save();
        else
          cancelOnEscape(e, () => {
            // the field's removal must not save what Escape threw away, nor a save on its way be undone
            if (saving.current) return;
            saving.current = true;
            onClose();
          });
      }}
    />
  );
}
