// A file view's code navigation: the outline, go to definition and find references, the way back and forward, and the file's history, with the header buttons, menu items, keys and list they show.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { hasDraft, fileDraft, draftPaths } from '../../../lib/fileDrafts';
import { hasSymbols, lookup, shownPath, type Decl, type LookupKind, type NavHit, type SymbolKind } from '../../../lib/codeNav';
import { navKeys, recordJump, setNavList, setPending, step, useFolderNav, walkKey, type Place } from '../../../lib/fileNav';
import { blameAge } from '../../../lib/gitBlame';
import { imeComposing } from '../../../lib/focus';
import { errorText, ignoring, noteIgnored } from '../../../lib/ignored';
import { native } from '../../../lib/native';
import { dirname, isRootPath, isUnder, joinPath, samePath } from '../../../lib/paths';
import { isMac } from '../../../lib/platform';
import { useEffectOn } from '../../../lib/effects';
import { get, toast } from '../../../store/core';
import { openChanges } from '../../../store/panes';
import { ArrowLeft, ArrowRight, ListTree, Spinner, X } from '../../ui/icons';
import { MenuItem } from '../../ui/Popover';
import { FileNavList, type NavRow } from './FileNav';
import { readHistory, type FileCommit, type FileHistory } from './fileHistory';
import type { FileCodeHandle } from './FileCode';

/** How long a lookup runs before it says so. */
export const SEARCHING_AFTER_MS = 300;
/** How long after an edit the outline is read again. */
export const OUTLINE_AFTER_MS = 300;

export const BADGES: Record<SymbolKind, string> = {
  function: 'f',
  method: 'm',
  class: 'C',
  type: 'T',
  interface: 'I',
  enum: 'E',
  value: 'v',
  heading: '#',
};

const parse = async (path: string, text: string) => (await import('./editor/symbols')).parseFile(path, text);

/** The outline's rows: what a person would look for, so no locals and no plain values. */
export const outlined = (decls: Decl[]) => decls.filter((d) => !d.local && d.kind !== 'value');

/** The folder a lookup searches: the pane's when the file is inside, else its repository or folder; null for home or the root. */
export async function searchRoot(path: string, cwd: string, home: string | undefined): Promise<string | null> {
  const root = cwd && isUnder(path, cwd) ? cwd : ((await native.git.info(dirname(path)))?.root ?? dirname(path));
  return isRootPath(root) || (home && samePath(root, home)) ? null : root;
}

const exists = async (path: string) => hasDraft(path) || (await native.fs.readText(path)) != null;

export function useFileNav({
  root: pane,
  path,
  cwd,
  text: given,
  code,
  codeShown,
  external,
  chatId,
  showSource,
  onNavigate,
}: {
  /** the file view itself */
  root: RefObject<HTMLElement | null>;
  path: string;
  cwd: string;
  /** the file's text with any unsaved edit, once read */
  text: string | null;
  code: RefObject<FileCodeHandle | null>;
  codeShown: boolean;
  /** an image or document: nothing to navigate */
  external: boolean;
  chatId?: string | null;
  showSource: () => void;
  onNavigate: (path: string) => void;
}) {
  const text = useMemo(() => given?.replace(/\r\n/g, '\n') ?? null, [given]);
  const nav = useFolderNav(cwd);
  const readable = text !== null && !external;
  const symbols = readable && hasSymbols(path);
  const [panel, setPanel] = useState<'outline' | 'history' | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<string | null>(null);

  const editor = () => code.current?.editor() ?? null;
  /** The keyboard goes back to the code, or to the view of a file shown another way: with nothing focused no key is heard. */
  const focusBack = () => (editor()?.view ?? pane.current)?.focus();
  /** Drop the lookup under way: its answer neither jumps nor shows. */
  const cancel = () => {
    epoch.current++;
    clearTimeout(timer.current);
    setSearching(false);
    setBusy(false);
    const root = running.current;
    running.current = null;
    if (root) native.search.text(root, '', { lane: 'code-nav' }).catch((error) => noteIgnored('stop a code search', error));
  };
  const stop = useRef(cancel);
  stop.current = cancel;
  // typing, another file or a closed view ends a lookup
  useEffect(() => () => stop.current(), []);
  useEffectOn([text], () => {
    if (running.current !== null || busy) stop.current();
  });

  const here = (): Place => {
    const caret = codeShown ? editor()?.caret() : null;
    return { path, line: caret?.line ?? 1, column: caret?.column ?? 0 };
  };
  const goTo = (to: Place, from: Place = here()) => {
    recordJump(cwd, from, to);
    setPending(cwd, to);
    if (to.path !== path) onNavigate(to.path);
    else if (!codeShown) showSource();
  };
  const walk = (direction: 'back' | 'forward') => {
    cancel();
    step(cwd, direction, here(), exists).then(
      (to) => {
        if (!to) return;
        onNavigate(to.path);
        if (to.path === path && !codeShown) showSource();
      },
      (error) => toast(`Couldn't go ${direction}: ${errorText(error)}`, 'error'),
    );
  };

  const look = async (kind: LookupKind, offset: number) => {
    cancel();
    setPanel(null);
    setNavList(cwd, null);
    const mine = epoch.current;
    const alive = () => epoch.current === mine;
    const from = here();
    setBusy(true);
    timer.current = setTimeout(() => setSearching(true), SEARCHING_AFTER_MS);
    try {
      const root = await searchRoot(path, cwd, get().home);
      if (!alive()) return;
      running.current = root;
      // gone only with this view, and then nobody waits
      const view = editor()!;
      const result = await lookup(
        kind,
        { root, path, text: text!, offset },
        {
          search: (folder, query, opts) => native.search.text(folder, query, opts),
          read: async (file) => fileDraft(file)?.text ?? (await native.fs.readText(file)),
          parse,
          server: (ask) => view.ask(ask, offset),
          drafts: draftPaths,
          alive,
        },
      );
      if (!result || !alive()) return;
      const jump = result.jump;
      if (jump) goTo({ ...jump, word: result.word }, from);
      else setNavList(cwd, result);
    } catch (error) {
      // a search another view's lookup replaced says nothing
      if (alive() && !/replaced by a newer/.test(errorText(error))) toast(`Couldn't search: ${errorText(error)}`, 'error');
    }
    if (!alive()) return;
    running.current = null;
    clearTimeout(timer.current);
    setSearching(false);
    setBusy(false);
  };

  const close = () => {
    cancel();
    setPanel(null);
    setNavList(cwd, null);
    focusBack();
  };
  const openPanel = (which: 'outline' | 'history') => {
    cancel();
    setNavList(cwd, null);
    setPanel(which);
  };
  const toggleOutline = () => (panel === 'outline' ? close() : openPanel('outline'));

  // the outline, read again a moment after an edit
  const [decls, setDecls] = useState<Decl[] | null>(null);
  const read = useRef(false);
  useEffectOn([panel === 'outline', text], () => {
    if (panel !== 'outline' || text === null) {
      read.current = false;
      return;
    }
    let alive = true;
    const wait = setTimeout(
      () => {
        parse(path, text)
          .then((parsed) => {
            if (!alive) return;
            read.current = true;
            setDecls(outlined(parsed!.decls));
          })
          .catch(ignoring("read a file's symbols"));
      },
      read.current ? OUTLINE_AFTER_MS : 0,
    );
    return () => {
      alive = false;
      clearTimeout(wait);
    };
  });

  const [history, setHistory] = useState<{ path: string; value: FileHistory } | null>(null);
  useEffectOn([panel === 'history', path], () => {
    if (panel !== 'history') return;
    setHistory(null);
    let alive = true;
    readHistory(path).then(
      (value) => alive && setHistory({ path, value }),
      (error) => alive && setHistory({ path, value: { error: errorText(error) } }),
    );
    return () => {
      alive = false;
    };
  });

  /** A commit opens in Changes when Changes shows this file's repository, else its id is copied. */
  const openCommit = async (commit: FileCommit) => {
    const chat = (chatId ? get().threads[chatId]?.cwd : undefined) || cwd;
    const [file, shown] = await Promise.all([native.git.info(dirname(path)), native.git.info(chat)]);
    if (file?.root && shown?.root && samePath(file.root, shown.root))
      return openChanges({ scope: `commit:${commit.sha}`, file: joinPath(file.root, commit.path) });
    await navigator.clipboard.writeText(commit.sha);
    toast('Copied commit id');
  };
  const pickCommit = (commit: FileCommit) =>
    void openCommit(commit).catch((error) => toast(`Couldn't open the commit: ${errorText(error)}`, 'error'));

  const results = nav.list;
  const list = () => {
    if (searching)
      return (
        <div className="file-nav file-nav-searching" role="status">
          <Spinner size={12} />
          <span className="file-nav-title">Searching…</span>
          <button
            type="button"
            className="icon-btn xs"
            aria-label="Stop searching"
            onClick={() => {
              cancel();
              focusBack();
            }}
          >
            <X size={14} />
          </button>
        </div>
      );
    if (panel === 'outline' && symbols && decls) {
      const caret = editor()?.caret().line ?? 0;
      const current = decls.findLast((d) => d.line <= caret);
      const rows: NavRow[] = decls.map((d) => ({
        key: `${d.from}`,
        name: d.name,
        badge: BADGES[d.kind],
        depth: d.depth,
        current: d === current,
        onPick: () => {
          setPanel(null);
          goTo({ path, line: d.line, column: d.column, word: d.name });
        },
      }));
      return (
        <FileNavList
          key="outline"
          label="Outline"
          filter="Filter symbols"
          rows={rows}
          empty={rows.length ? 'No matching symbols' : 'No symbols in this file'}
          onClose={close}
        />
      );
    }
    if (panel === 'history') {
      const value = history?.path === path ? history.value : null;
      const rows: NavRow[] =
        value && 'commits' in value
          ? value.commits.map((c) => ({
              key: c.sha,
              name: c.subject,
              detail: c.author,
              meta: `${blameAge(c.time)}  ${c.sha.slice(0, 7)}`,
              onPick: () => pickCommit(c),
            }))
          : [];
      return (
        <FileNavList
          key="history"
          label="File history"
          rows={rows}
          empty={!value ? <Spinner size={12} /> : 'error' in value ? value.error : 'No commits for this file yet.'}
          onClose={close}
        />
      );
    }
    if (!results || !readable) return null;
    const root = cwd || dirname(path);
    const pick = (hit: NavHit) => goTo({ path: hit.path, line: hit.line, column: hit.column, word: results.word });
    return (
      <FileNavList
        key={`${results.title}:${results.hits.length}`}
        label={results.title}
        rows={results.hits.map((hit) => ({
          key: `${hit.path}:${hit.line}:${hit.column}`,
          name: `${shownPath(hit.path, root)}:${hit.line}`,
          detail: hit.text,
          onPick: () => pick(hit),
        }))}
        empty={results.empty}
        note={[results.more && 'More results are not shown.', results.note].filter(Boolean).join(' ') || undefined}
        onClose={close}
      />
    );
  };

  const caretLookup = (kind: LookupKind) => () => {
    const caret = editor()?.caret();
    if (caret) void look(kind, caret.offset);
  };
  const walked = nav.back.length > 0 || nav.forward.length > 0;
  return {
    lookup: (kind: LookupKind, offset: number) => void look(kind, offset),
    /** a go-to-line jump */
    jumped: (from: { line: number; column: number }, line: number) => recordJump(cwd, { path, ...from }, { path, line, column: 0 }),
    buttons: (
      <>
        {walked && (
          <>
            <button
              type="button"
              className="cp-tool"
              aria-label="Previous place"
              title="Previous place"
              disabled={!nav.back.length}
              onClick={() => walk('back')}
            >
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              className="cp-tool"
              aria-label="Next place"
              title="Next place"
              disabled={!nav.forward.length}
              onClick={() => walk('forward')}
            >
              <ArrowRight size={14} />
            </button>
          </>
        )}
        {symbols && (
          <button
            type="button"
            className={`cp-tool ${panel === 'outline' ? 'on' : ''}`}
            aria-label="Outline"
            aria-pressed={panel === 'outline'}
            title={`Outline (${navKeys(isMac).outline})`}
            onClick={toggleOutline}
          >
            <ListTree size={14} />
          </button>
        )}
      </>
    ),
    lookupItems: codeShown && (
      <>
        <MenuItem shortcut="F12" onSelect={caretLookup('definition')}>
          Go to definition
        </MenuItem>
        <MenuItem shortcut={navKeys(isMac).references} onSelect={caretLookup('references')}>
          Find references
        </MenuItem>
      </>
    ),
    historyItem: readable && <MenuItem onSelect={() => openPanel('history')}>File history</MenuItem>,
    panel: list(),
    /** the view's own keys, read before the editor's */
    onKeyDown: (e: ReactKeyboardEvent) => {
      const plain = e.ctrlKey && !e.metaKey && !e.altKey;
      const direction = walkKey(e, isMac);
      if (direction && nav[direction].length) walk(direction);
      else if (plain && e.shiftKey && e.code === 'KeyO' && symbols) toggleOutline();
      else if (e.key === 'Escape' && busy && !imeComposing(e)) cancel();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
