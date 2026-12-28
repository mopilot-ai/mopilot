// Settings → Browser → Profiles: the named profiles of the built-in browser, each with its own sign-ins, site data, permissions and saved passwords.
import { useState } from 'react';
import { DEFAULT_NAME, MAX_NAME } from '../../../../shared/browserProfiles.mjs';
import { native } from '../../../lib/native';
import type { BrowserProfile } from '../../../lib/native/browser';
import { isEnter } from '../../../lib/focus';
import { profileChange, useBrowserProfiles } from '../../../store/browserProfiles';
import { toast } from '../../../store/core';
import { Modal } from '../../ui/Modal';
import { ConfirmDialog } from '../../plugins/ConfirmDialog';
import { Group, Row } from './Controls';

type Sheet = { kind: 'new' } | { kind: 'rename' | 'clear' | 'delete'; profile: BrowserProfile };

/** New profile and Rename: a refusal keeps the sheet open with what was typed. */
function NameSheet({ profile, onClose }: { profile?: BrowserProfile; onClose: () => void }) {
  const [name, setName] = useState(profile?.name ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    // a second Enter while the first is saved would make two
    if (busy) return;
    setBusy(true);
    const api = native.browser.profiles;
    if (await profileChange(profile ? api.rename(profile.id, name) : api.create(name))) onClose();
    else setBusy(false);
  };
  return (
    <Modal title={profile ? 'Rename profile' : 'New profile'} onClose={onClose}>
      <div className="machine-sheet">
        <input
          className="text-input"
          autoFocus
          // counted in code points by main; this only stops a runaway paste
          maxLength={MAX_NAME * 2}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => isEnter(e) && void save()}
          aria-label="Profile name"
        />
        <div className="machine-sheet-actions">
          <button type="button" className="btn-pill soft" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-pill primary" disabled={busy} onClick={() => void save()}>
            {profile ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function BrowserProfiles({ onCleared = () => undefined }: { onCleared?: () => void }) {
  const state = useBrowserProfiles();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const close = () => setSheet(null);
  if (!state.supported) return null;
  const api = native.browser.profiles;
  const clear = async (profile: BrowserProfile) => {
    close();
    if (await profileChange(api.clear(profile.id))) toast(`Cleared the data of ${profile.name}`);
    onCleared();
  };
  const remove = (profile: BrowserProfile) => {
    close();
    void profileChange(api.remove(profile.id));
  };
  return (
    <Group title="Browser profiles" desc="For the built-in browser, each with its own sign-ins and passwords">
      {state.error ? (
        <Row title={state.error} desc="Start over replaces the list with an empty one.">
          <button type="button" className="btn-pill soft" onClick={() => void profileChange(api.reset())}>
            Start over
          </button>
        </Row>
      ) : (
        <>
          <Row title={DEFAULT_NAME} desc={'History and claude.ai sign-in stay here'} />
          {state.profiles.map((profile) => (
            <Row key={profile.id} title={profile.name}>
              <button type="button" className="btn-pill soft" onClick={() => setSheet({ kind: 'rename', profile })}>
                Rename
              </button>
              <button type="button" className="btn-pill soft" onClick={() => setSheet({ kind: 'clear', profile })}>
                Clear data
              </button>
              <button type="button" className="btn-pill soft" onClick={() => setSheet({ kind: 'delete', profile })}>
                Delete
              </button>
            </Row>
          ))}
          <Row title="Add a profile" desc="For example Work or Client">
            <button type="button" className="btn-pill soft" onClick={() => setSheet({ kind: 'new' })}>
              New profile
            </button>
          </Row>
        </>
      )}
      {sheet?.kind === 'new' && <NameSheet onClose={close} />}
      {sheet?.kind === 'rename' && <NameSheet profile={sheet.profile} onClose={close} />}
      {sheet?.kind === 'clear' && (
        <ConfirmDialog
          title={`Clear cookies, site data and cache for \u201c${sheet.profile.name}\u201d?`}
          detail="Its saved passwords stay."
          action="Clear data"
          focusCancel
          onConfirm={() => void clear(sheet.profile)}
          onClose={close}
        />
      )}
      {sheet?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete \u201c${sheet.profile.name}\u201d and all its data?`}
          detail="Its passwords are deleted and its tabs close. Chats using it go back to their usual profile."
          action="Delete"
          focusCancel
          onConfirm={() => remove(sheet.profile)}
          onClose={close}
        />
      )}
    </Group>
  );
}
