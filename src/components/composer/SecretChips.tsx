// The composer's secrets: a chip per secret (name and dots, never the value) and the "Add a secret" dialog.
import { useState, type RefObject } from 'react';
import { secretName } from '../../../shared/secretShape.mjs';
import { isEnter } from '../../lib/focus';
import { chipsOf, openAddSecret, setChips, addChip, useChipsOf, useSecretChips } from '../../store/secretChips';
import { Lock, X } from '../ui/icons';
import { Modal } from '../ui/Modal';
import { SecretField } from '../ui/SecretField';
import { insertComposerText } from './composerReferenceChips';
import { useSavedSecrets } from './useSavedSecrets';

export function SecretChips({ draftKey, box }: { draftKey: string; box: RefObject<unknown> }) {
  const chips = useChipsOf(draftKey);
  const adding = useSecretChips((s) => s.adding === draftKey);
  const drop = (id: number) =>
    setChips(
      draftKey,
      chipsOf(draftKey).filter((c) => c.id !== id),
    );
  return (
    <>
      {chips.length > 0 && (
        <div className="secret-chips">
          {chips.map((chip) => (
            <div key={chip.id} className="secret-chip">
              <Lock size={13} />
              <input
                className="secret-chip-name"
                aria-label="Secret name"
                value={chip.name}
                size={Math.max(8, chip.name.length)}
                spellCheck={false}
                readOnly={!!chip.from}
                onChange={(e) =>
                  setChips(
                    draftKey,
                    chipsOf(draftKey).map((c) => (c.id === chip.id ? { ...c, name: secretName(e.target.value) } : c)),
                  )
                }
              />
              <span className="secret-chip-dots" aria-label="Hidden value">
                ••••••
              </span>
              {!chip.from && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    drop(chip.id);
                    const editor = box.current as HTMLElement;
                    editor.focus();
                    insertComposerText(editor, chip.value);
                  }}
                >
                  Keep as text
                </button>
              )}
              <button type="button" className="icon-btn xs" aria-label={`Remove ${chip.name}`} onClick={() => drop(chip.id)}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {adding && <AddSecretDialog draftKey={draftKey} />}
    </>
  );
}

function AddSecretDialog({ draftKey }: { draftKey: string }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const ready = name !== '' && value !== '';
  const close = () => openAddSecret(null);
  const add = () => {
    if (!ready) return;
    addChip(draftKey, name, value);
    close();
  };
  return (
    <Modal title="Add a secret" onClose={close}>
      <div className="secret-form">
        <input
          autoFocus
          className="secret-field"
          aria-label="Name"
          placeholder="Name, such as API_KEY"
          value={name}
          spellCheck={false}
          onChange={(e) => setName(secretName(e.target.value))}
          onKeyDown={(e) => {
            if (isEnter(e)) add();
          }}
        />
        <SecretField label="Secret" placeholder="Secret" value={value} onChange={setValue} onEnter={add} />
        <SavedChoices draftKey={draftKey} />
        <div className="secret-actions">
          <button type="button" className="btn sm" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn primary sm" disabled={!ready} onClick={add}>
            Add
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A secret saved before: the person hands it to this chat's agent, which is told its name and file. */
function SavedChoices({ draftKey }: { draftKey: string }) {
  const { rows, chatName } = useSavedSecrets();
  if (!rows.length) return null;
  return (
    <div className="secret-saved" role="group" aria-label="Saved secrets">
      {rows.map((s) => (
        <button
          key={s.id}
          type="button"
          className="secret-saved-row"
          onClick={() => {
            addChip(draftKey, s.name, '', s.id);
            openAddSecret(null);
          }}
        >
          <Lock size={13} />
          <span>{s.name}</span>
          <span className="secret-saved-chat">{chatName(s)}</span>
        </button>
      ))}
    </div>
  );
}
