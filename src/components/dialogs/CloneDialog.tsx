// "Clone a repository": its address, the folder it goes into, git's progress, and the project it becomes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { cloneSource } from '../../../shared/cloneSource.mjs';
import { native } from '../../lib/native';
import { errorText, ignoring } from '../../lib/ignored';
import { busyField, isEnter } from '../../lib/focus';
import { abbreviateHome, dirname, isUnder, joinPath } from '../../lib/paths';
import { useStore } from '../../store/core';
import { navigate } from '../../store/panes';
import { createProject, newChatProject } from '../../store/projects';
import { selectLocalProject } from '../../store/localProjectDraft';
import { closeClone, useCloneDialog, type CloneRequest } from '../../store/cloneDialog';
import { Modal } from '../ui/Modal';

export function CloneDialog() {
  const request = useCloneDialog((s) => s.request);
  return request ? <Clone request={request} /> : null;
}

/** Beside the project the next chat would be in: people keep their checkouts together. */
function usualFolder() {
  const { home } = useStore.getState();
  const beside = newChatProject()?.roots[0]?.path;
  // a project that is the home folder itself has nothing usable beside it
  return beside && !isUnder(home, dirname(beside)) ? dirname(beside) : home;
}

function Clone({ request }: { request: CloneRequest }) {
  const [source, setSource] = useState(request.source ?? '');
  const [parent, setParent] = useState(usualFolder);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  /** git at work, then the project being saved: neither is over until the dialog can close */
  const [phase, setPhase] = useState<'idle' | 'cloning' | 'saving'>('idle');
  const busy = phase !== 'idle';
  /** names the clone that runs, for its progress and its stop */
  const key = useRef('');
  const field = useRef<HTMLInputElement>(null);
  const from = cloneSource(source);
  const typed = 'error' in from ? from.error : '';
  const place = 'error' in from ? parent : joinPath(parent, from.name);
  useEffect(() => field.current?.focus(), []);

  const clone = async () => {
    if (busy || 'error' in from) return;
    key.current = crypto.randomUUID();
    setPhase('cloning');
    setError('');
    setProgress('Connecting\u2026');
    const off = native.git.onCloneProgress((p) => p.key === key.current && setProgress(`${p.phase} ${p.percent}%`));
    const made = await native.git
      .clone(key.current, source, parent)
      .catch((e: unknown) => ({ ok: false as const, error: errorText(e), stopped: undefined }));
    off();
    setPhase('saving');
    setProgress('');
    const id = made.ok ? await createProject(made.path) : null;
    setPhase('idle');
    if (!made.ok) return setError(made.error);
    // createProject said why; the folder is there, so the same press finds it
    if (!id) return;
    closeClone();
    if (request.then) return request.then();
    selectLocalProject(id);
    navigate({ name: 'home', cwd: made.path });
  };
  const choose = async () => {
    const picked = await native.dialog.openFolder().catch(ignoring('pick a folder to clone into'));
    if (!picked) return;
    setParent(picked);
    // what went wrong was about the folder before
    setError('');
  };
  // a running clone is stopped with its own button, so Escape or a stray click can't throw it away
  const close = useCallback(() => busy || closeClone(), [busy]);

  return (
    <Modal title="Clone a repository" onClose={close} locked={busy}>
      <div className="host-picker">
        <input
          ref={field}
          className="text-input"
          aria-label="Repository"
          placeholder="github.com/owner/repository"
          spellCheck={false}
          value={source}
          {...busyField(busy)}
          onKeyDown={(e) => isEnter(e) && void clone()}
          onChange={(e) => {
            setSource(e.target.value);
            setError('');
          }}
        />
        <div className="host-picker-path">
          <span title={place}>
            <bdi>{abbreviateHome(place)}</bdi>
          </span>
          <button type="button" className="btn sm" disabled={busy} onClick={() => void choose()}>
            Change folder
          </button>
        </div>
        {(error || typed) && (
          <p className="host-picker-notice" role="alert">
            {error || typed}
          </p>
        )}
        {progress && (
          <p className="host-picker-progress" role="status">
            {progress}
          </p>
        )}
        <div className="acct-dialog-actions">
          <button
            type="button"
            className="btn sm"
            disabled={phase === 'saving'}
            onClick={() => (busy ? void native.git.cloneStop(key.current) : closeClone())}
          >
            {busy ? 'Stop' : 'Cancel'}
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn primary sm" disabled={busy || 'error' in from} onClick={() => void clone()}>
            Clone
          </button>
        </div>
      </div>
    </Modal>
  );
}
