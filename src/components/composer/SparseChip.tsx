// The new-chat context bar's sparse checkout chip: all of the repository or a saved set of folders for the new worktree, and the dialog that makes and edits a set.
import { useId, useState } from 'react';
import { chooseSparse as pickFor, useSparseChoice } from '../../store/sparseChoice';
import { useFlag } from '../../lib/flags';
import { native } from '../../lib/native';
import { errorText, noteIgnored } from '../../lib/ignored';
import { imeComposing } from '../../lib/focus';
import { useEffectOn } from '../../lib/effects';
import type { SparsePreset } from '../../lib/native/env';
import { sparseLines } from '../../../shared/vendor/orca-worktrees/sparsePresets.mjs';
import { MenuList, MenuRow } from '../ui/MenuList';
import { Popover, useAnchor } from '../ui/Popover';
import { Check, ChevronDown } from '../ui/icons';

const folders = (n: number) => `${n} ${n === 1 ? 'folder' : 'folders'}`;

type Choice = { key: string; title: string; desc?: string; checked?: boolean; run: () => void };

export function SparseChip({ path }: { path: string }) {
  const on = useFlag('shared.worktrees.flow');
  const picked = useSparseChoice((s) => (s.choice?.path === path ? s.choice : null));
  const menu = useAnchor<HTMLButtonElement>();
  const [presets, setPresets] = useState<SparsePreset[]>([]);
  const [editing, setEditing] = useState<SparsePreset | 'new' | null>(null);
  // read when the menu opens: presets saved from another window show up
  useEffectOn([path, on, menu.open], () => {
    let live = true;
    if (on && menu.open)
      native.env
        .sparsePresets(path)
        .then((found) => live && setPresets(found))
        .catch((e) => noteIgnored('read the sparse checkout presets', e));
    return () => {
      live = false;
    };
  });
  if (!on) return null;
  const saved = presets.find((p) => p.id === picked?.id);
  const rows: Choice[] = [
    { key: 'full', title: 'Full checkout', checked: !picked, run: () => pickFor(path, null) },
    ...presets.map((p) => ({
      key: p.id,
      title: p.name,
      desc: folders(p.directories.length),
      checked: p.id === picked?.id,
      run: () => pickFor(path, p),
    })),
    ...(saved ? [{ key: 'edit', title: `Edit “${saved.name}”…`, run: () => setEditing(saved) }] : []),
    { key: 'new', title: 'New preset…', run: () => setEditing('new') },
  ];
  const label = picked?.name ?? 'Full checkout';
  return (
    <>
      <button
        ref={menu.ref}
        type="button"
        className={`ctx-wt-sparse ${menu.open ? 'active' : ''}`}
        onClick={menu.toggle}
        aria-label={`Checkout: ${label}`}
        title="Folders the worktree checks out"
      >
        {/* all of the repository is the usual case: only a picked set takes a name in the bar */}
        {picked && <span>{label}</span>}
        <ChevronDown size={13} strokeWidth={1.8} />
      </button>
      <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="top-start">
        <SparseMenu
          rows={rows.map((r) => ({
            ...r,
            run: () => {
              menu.close();
              r.run();
            },
          }))}
        />
      </Popover>
      {editing && <SparseDialog path={path} preset={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function SparseMenu({ rows }: { rows: Choice[] }) {
  return (
    <MenuList className="menu sparse-menu" label="Checkout">
      {rows.map((r) => (
        <MenuRow key={r.key} {...(r.checked === undefined ? {} : { role: 'menuitemradio', 'aria-checked': r.checked })} onClick={r.run}>
          <span className="menu-label">
            <span className="menu-title">{r.title}</span>
            {r.desc && <span className="menu-desc">{r.desc}</span>}
          </span>
          <span className="menu-check">{r.checked ? <Check size={15} strokeWidth={2} /> : null}</span>
        </MenuRow>
      ))}
    </MenuList>
  );
}

/** Make a preset, or change or delete `preset`. Saving picks it. */
export function SparseDialog({ path, preset, onClose }: { path: string; preset: SparsePreset | null; onClose: () => void }) {
  const [name, setName] = useState(preset?.name ?? '');
  const [text, setText] = useState(preset?.directories.join('\n') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const label = useId();
  const hint = useId();
  // what was refused is no longer what is typed
  const edit = (set: (v: string) => void, value: string) => {
    set(value);
    setError(null);
  };
  /** Run one change in main; it cannot reject, and leaves the dialog open saying why when refused. */
  const change = async (run: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const why = await run().catch(errorText);
    setBusy(false);
    if (why) setError(why);
    else onClose();
  };
  const save = () =>
    change(async () => {
      const r = await native.env.sparseSave(path, { id: preset?.id, name, directories: sparseLines(text) });
      if (!r.ok) return r.error;
      pickFor(path, r.preset);
      return null;
    });
  const remove = () =>
    change(async () => {
      if (!(await native.env.sparseRemove(path, preset!.id))) return "Couldn't delete the preset.";
      pickFor(path, null);
      return null;
    });
  return (
    <div className="sketch-backdrop" onKeyDown={(e) => e.key === 'Escape' && !imeComposing(e) && onClose()}>
      <form
        className="dialog acct-dialog sparse-dialog"
        role="dialog"
        aria-labelledby={label}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="dialog-head">
          <span id={label}>{preset ? 'Edit sparse preset' : 'New sparse preset'}</span>
        </div>
        <label className="sparse-field">
          Name
          <input className="text-input" autoFocus value={name} onChange={(e) => edit(setName, e.target.value)} />
        </label>
        <label className="sparse-field">
          Folders, one a line
          <textarea
            className="text-area settings-textarea"
            rows={4}
            aria-describedby={hint}
            value={text}
            onChange={(e) => edit(setText, e.target.value)}
          />
        </label>
        <p id={hint} className="acct-dialog-hint">
          Root files are always kept.
        </p>
        {error && (
          <p className="config-warning" role="alert">
            {error}
          </p>
        )}
        <div className="acct-dialog-actions">
          {preset && (
            <button type="button" className="btn sm" disabled={busy} onClick={() => void remove()}>
              Delete preset
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary sm" disabled={busy}>
            Save preset
          </button>
        </div>
      </form>
    </div>
  );
}
