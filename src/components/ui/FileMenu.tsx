// One path menu for every surface that shows a file: open it, copy its path or text, or reveal it in Finder.

import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Menu, MenuItem, useAnchor } from './Popover';
import { Ellipsis } from './icons';
import { copyText } from '../../session/clipboard';
import { openFile, openMessagePath, revealPath } from '../../session/open';
import { native } from '../../lib/native';
import { toast, toastFailure } from '../../store/core';
import { basename } from '../../lib/paths';
import { revealItem } from '../../lib/platform';
import { useNotOnThisMac } from '../../lib/remoteFolder';

/** What the menu is for: a file offers its text and its default app, a folder neither. Unset, only the path items. */
export type FileKind = 'file' | 'dir';

/** Copy a text file's contents: main caps the read, a file with NUL or undecodable bytes is binary and says so. */
async function copyContents(path: string): Promise<void> {
  const name = basename(path);
  let text: string | null;
  try {
    text = await native.fs.readText(path);
  } catch (error) {
    toastFailure(`Couldn't copy ${name}`)(error);
    return;
  }
  if (text === null) toast(`Couldn't copy ${name}: the file is gone`, 'error');
  else if (text.includes('\0') || text.includes('\uFFFD')) toast(`Couldn't copy ${name}: not a text file`, 'error');
  else copyText(text, 'Copied file contents');
}

/** Copy the file or folder itself, to paste into Finder, a mail or a chat. */
async function copyItself(path: string, what: string): Promise<void> {
  const name = basename(path);
  try {
    if (await native.clipboard.writeFile(path)) toast(`Copied ${what}`);
    else toast(`Couldn't copy ${name}: the ${what} is gone`, 'error');
  } catch (error) {
    toastFailure(`Couldn't copy ${name}`)(error);
  }
}

/** The keyboard's way to a context menu: Shift-F10 and the Context Menu key. */
const asksForMenu = (e: KeyboardEvent) => e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);

/** Where the menu opens: the point a right-click or the keyboard named, or null for the trigger button. */
type At = { x: number; y: number } | null;

export interface FileMenu {
  /** For the element the path belongs to: a right-click, Shift-F10 or the Context Menu key opens the menu. */
  target: {
    'aria-haspopup': 'menu';
    onContextMenu: (e: MouseEvent) => void;
    onKeyDown: (e: KeyboardEvent) => void;
  };
  /** For a button that opens the same menu; spread it first, so a surface's own label or disabled state wins. */
  trigger: {
    ref: (el: HTMLElement | null) => void;
    'aria-label': string;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    onClick: () => void;
  };
  /** The menu itself, rendered beside the surface's own markup. */
  menu: ReactNode;
}

/**
 * The one path menu (ChatGPT's order: Open, Open with default app, Copy path, Copy file contents, Reveal in Finder; Copy file after the path).
 * Every surface showing a file path reaches Reveal in Finder through this hook: by a right-click
 * or the keyboard on the path's own element (`target`), by a button of its own (`trigger`), or both. `copy` is what
 * Copy path writes when that isn't the revealed path (a diff row copies the path it displays); `revealOff` greys
 * Reveal in Finder with that reason (the file is not on this Mac, so it cannot be copied either); `extra` adds the surface's own items below; `kind` adds the open and copy-contents items.
 */
export function useFileMenu(
  path: string,
  { extra, copy, revealOff: off, kind }: { extra?: ReactNode; copy?: string; revealOff?: string; kind?: FileKind } = {},
): FileMenu {
  // in a chat on a machine the path is that machine's: the one of the same name here is another file
  const elsewhere = useNotOnThisMac();
  const revealOff = off ?? elsewhere;
  const m = useAnchor<HTMLElement>();
  const [at, setAt] = useState<At>(null);
  const openAt = (point: At) => {
    setAt(point);
    m.setOpen(true);
  };
  return {
    target: {
      'aria-haspopup': 'menu',
      onContextMenu: (e) => {
        // the innermost path's menu, not also the row's around it
        e.preventDefault();
        e.stopPropagation();
        openAt({ x: e.clientX, y: e.clientY });
      },
      onKeyDown: (e) => {
        // every other key is the element's
        if (!asksForMenu(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        openAt({ x: box.left, y: box.bottom });
      },
    },
    trigger: {
      ref: m.ref,
      'aria-label': 'File actions',
      'aria-haspopup': 'menu',
      'aria-expanded': m.open,
      onClick: () => {
        // the button's own menu, wherever the last right-click was
        setAt(null);
        m.toggle();
      },
    },
    menu: (
      <Menu anchor={at ?? m.anchor} open={m.open} onClose={m.close} placement={at ? 'bottom-start' : 'bottom-end'} width={200}>
        {kind && (
          <MenuItem onSelect={() => void openMessagePath(path)}>
            {kind === 'dir' ? 'Open folder' : /\.html?$/i.test(path) ? 'View in browser' : 'Open file'}
          </MenuItem>
        )}
        {kind === 'file' && <MenuItem onSelect={() => openFile(path)}>Open with default app</MenuItem>}
        <MenuItem onSelect={() => copyText(copy ?? path, 'Copied path')}>Copy path</MenuItem>
        {revealOff === undefined && (
          <MenuItem onSelect={() => void copyItself(path, kind === 'dir' ? 'folder' : 'file')}>
            {kind === 'dir' ? 'Copy folder' : 'Copy file'}
          </MenuItem>
        )}
        {kind === 'file' && <MenuItem onSelect={() => void copyContents(path)}>Copy file contents</MenuItem>}
        {revealOff === undefined ? (
          <MenuItem onSelect={() => revealPath(path)}>{revealItem()}</MenuItem>
        ) : (
          <MenuItem disabled description={revealOff}>
            {revealItem()}
          </MenuItem>
        )}
        {extra}
      </Menu>
    ),
  };
}

/** One path menu for the many rows of a tree: `of` gives a row what `target` gives a single element. */
export function useRowFileMenu({ revealOff }: { revealOff?: string } = {}) {
  const [row, setRow] = useState<{ path: string; kind?: FileKind }>({ path: '' });
  const { target, menu } = useFileMenu(row.path, { kind: row.kind, revealOff });
  const of = (path: string, kind?: FileKind): FileMenu['target'] => ({
    ...target,
    onContextMenu: (e) => {
      setRow({ path, kind });
      target.onContextMenu(e);
    },
    onKeyDown: (e) => {
      if (asksForMenu(e)) setRow({ path, kind });
      target.onKeyDown(e);
    },
  });
  return { of, menu };
}

/** An ellipsis button opening the shared path menu, for a surface with room for one of its own. */
export function FileMenuButton({
  path,
  className = 'icon-btn xs',
  size = 14,
  copy,
}: {
  path: string;
  className?: string;
  size?: number;
  copy?: string;
}) {
  const m = useFileMenu(path, { copy });
  return (
    <>
      <button className={className} title="File actions" {...m.trigger}>
        <Ellipsis size={size} />
      </button>
      {m.menu}
    </>
  );
}
