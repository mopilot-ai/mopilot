// The stash's counter beside the composer's chips and the list it opens: each parked prompt restores into the box or is deleted; with none parked the list says how to park one.
import { useEffect, useRef } from 'react';
import { deleteStashed, useStash, type StashedPrompt } from '../../lib/promptStash';
import { relativeTime } from '../../lib/format';
import { shortcutLabel } from '../../lib/platform';
import { useShortcutHint } from '../../session/shortcutHints';
import { basename } from '../../lib/paths';
import { MenuList, MenuRow } from '../ui/MenuList';
import { Popover, Tooltip } from '../ui/Popover';
import { Layers, Trash2 } from '../ui/icons';

/** What a parked prompt shows as: its first line of text, else the names of what it carries. */
export function stashedTitle(e: StashedPrompt): string {
  const line = e.text.split('\n').find((l) => l.trim());
  return line?.trim() ?? e.attachments.map((a) => a.name || basename(a.path)).join(', ');
}

const attached = (e: StashedPrompt) => (e.attachments.length ? `${e.attachments.length} attached` : '');

export function ComposerStash({
  open,
  setOpen,
  composer,
  restore,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** the composer box: the list opens above it when no counter shows (the stash key with nothing parked) */
  composer: HTMLElement | null;
  restore: (entry: StashedPrompt) => Promise<void>;
}) {
  const stash = useStash();
  const button = useRef<HTMLButtonElement>(null);
  const hint = useShortcutHint()('stash-prompt');
  // Delete or Backspace on the row the keyboard is on removes it, as the row's own button does
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const id = document.querySelector<HTMLElement>('.stash-list .kbd-active')?.closest<HTMLElement>('[data-stash-id]')?.dataset.stashId;
      if (!id) return;
      e.preventDefault();
      deleteStashed(id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      {stash.length > 0 && (
        <Tooltip label="Stashed prompts" shortcut={hint}>
          <button
            ref={button}
            type="button"
            className={`composer-icon-btn stash-badge ${open ? 'active' : ''}`}
            aria-label="Stashed prompts"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Layers size={15} strokeWidth={1.7} />
            <span className="stash-count">{stash.length}</span>
          </button>
        </Tooltip>
      )}
      <Popover anchor={button.current ?? composer} open={open} onClose={() => setOpen(false)} placement="top-start">
        <MenuList className="menu stash-list" style={{ width: 320 }} label="Stashed prompts">
          <div className="hp-head">Stashed prompts</div>
          {!stash.length && (
            <div className="stash-empty">
              Press {hint ? shortcutLabel(hint) : 'the stash key'} with a prompt in the composer to stash it.
            </div>
          )}
          {stash.map((e) => (
            <div key={e.id} className="stash-item" data-stash-id={e.id}>
              <MenuRow
                className="has-desc"
                onClick={() => {
                  setOpen(false);
                  void restore(e);
                }}
              >
                <span className="menu-label">
                  <span className="menu-title">{stashedTitle(e)}</span>
                  <span className="menu-desc">{[relativeTime(e.createdAt / 1000), attached(e)].filter(Boolean).join(' · ')}</span>
                </span>
              </MenuRow>
              <Tooltip label="Delete">
                <button type="button" className="icon-btn xs" aria-label="Delete stashed prompt" onClick={() => deleteStashed(e.id)}>
                  <Trash2 size={14} strokeWidth={1.7} />
                </button>
              </Tooltip>
            </div>
          ))}
        </MenuList>
      </Popover>
    </>
  );
}
