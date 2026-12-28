// The search palette: chats (local and each harness's), actions (every app action and the open chat's own, all of them after '>') and Settings entries, the last searches with nothing typed, or files in files mode.
import { useDeletionVisibility } from '../../store/useDeletionVisibility';
import { deletionVisibility } from '../../store/deletionVisibility';
import { useShortcutHint } from '../../session/shortcutHints';

import { shortcutLabel } from '../../lib/platform';
import { cancelOnEscape } from '../../lib/focus';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useEffectOn } from '../../lib/effects';
import { SECTIONS } from '../pages/Settings';
import { useStore, set as setState, threadTitle } from '../../store/core';
import { navigate } from '../../store/panes';
import { ProjectMark } from '../sidebar/ProjectMark';
import { projectForThread, currentCwdForNewChat } from '../../store/projects';
import { searchThreads } from '../../store/connection';
import { native } from '../../lib/native';
import { canSelectChatSearch, mergeChatSearch } from '../../lib/chatSearch';
import { sectionNameOf, type SidebarSection } from '../../lib/chatSections';
import { CircleDot, Clock, FileText, MessageSquare, Search, X, Zap } from '../ui/icons';
import { useFlag } from '../../lib/flags';
import { issueLinkOf } from '../../lib/issuesPage';
import { openIssue } from '../pages/issues/state';
import { MenuRow, useListbox } from '../ui/MenuList';
import { errorText } from '../../lib/ignored';
import { openFile } from '../../session/open';
import { paletteActions, actionMatches, type PaletteAction } from '../../session/actionCatalog';
import { compactReason } from '../../session/compactReason';
import { onMachineNow } from '../../lib/hostChats';
import { focusedChat } from '../../store/split';
import { forgetSearch, rememberSearch, useRecentSearches } from '../../lib/recentSearches';

interface Entry {
  id: string;
  section: string;
  icon?: React.ReactNode;
  title: string;
  sub?: string;
  /** drawn before `sub`, as a project's mark */
  subMark?: ReactNode;
  right?: string;
  external?: boolean;
  run: () => void;
  canRun?: () => boolean;
  /** a row the field keeps open for (a recent search fills the field) */
  keepOpen?: boolean;
  /** an action that can't run now: dimmed, the reason is its text */
  off?: boolean;
  /** a recent search can be removed */
  remove?: () => void;
}

const NO_SECTIONS: SidebarSection[] = [];
const NO_PLACES: Record<string, string> = {};

/** With nothing typed, the quick actions of the first palette (their rows come from the action catalog). */
const QUICK = ['app-new-chat', 'app-open-folder', 'app-search-files'];

// Settings entries follow the Settings navigation order (as in the official palette).
const SETTINGS: [string, string, React.ReactNode, boolean?][] = SECTIONS.map((x) => [x.id, x.label, x.icon, x.external]);

/** Mounted for the app's life but reading only `searchOpen`: the body (every chat merged and filtered per store write) exists while open. */
export function SearchPalette() {
  return useStore((s) => s.searchOpen) ? <SearchPaletteBody /> : null;
}

function SearchPaletteBody() {
  useDeletionVisibility();
  const shortcut = useShortcutHint();
  const issuesPage = useFlag('shared.codeHost.pages');
  const mode = useStore((s) => s.searchMode);
  const threads = useStore((s) => s.threads);
  const initialTitles = useStore((s) => s.chatInitialTitles);
  const order = useStore((s) => s.threadOrder);
  const projects = useStore((s) => s.savedProjects);
  const [q, setQ] = useState('');
  const archivedAt = useStore((s) => s.claudeArchived);
  const segments = useStore((s) => s.segments);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const sections = useStore((s) => s.prefs.sidebarSections ?? NO_SECTIONS);
  const chatSection = useStore((s) => s.chatSection ?? NO_PLACES);
  const cwd = useStore(() => currentCwdForNewChat());
  const recents = useRecentSearches();
  const chatId = useStore((s) => focusedChat(s));
  const pinned = useStore((s) => !!chatId && !!s.pinned[chatId]);
  // a chat on a machine has its folder there, not here
  const folder = chatId && !onMachineNow(chatId) ? (threads[chatId]?.cwd ?? '') : '';
  const [compactWhy, setCompactWhy] = useState<{ chatId: string; why: string | null } | null>(null);
  useEffect(() => {
    if (!chatId) return;
    let live = true;
    compactReason(chatId).then(
      (why) => live && setCompactWhy({ chatId, why }),
      () => live && setCompactWhy(null),
    );
    return () => {
      live = false;
    };
  }, [chatId]);
  // '>' lists only actions, as the command menus of editors do
  const actionsOnly = mode === 'all' && q.trimStart().startsWith('>');
  const query = actionsOnly ? q.trimStart().slice(1).trim() : q.trim();
  const ownerCwd = mode === 'files' ? cwd : '';
  const [result, setResult] = useState<{
    query: string;
    mode: typeof mode;
    cwd: string;
    remote: Awaited<ReturnType<typeof searchThreads>> | null;
    files: Awaited<ReturnType<typeof native.search.files>>['files'];
    error: string | null;
  } | null>(null);
  // Retire selectable hits and failures in the render that changes owner, before debounce or effect cleanup.
  const current = result?.query === q && result.mode === mode && result.cwd === ownerCwd ? result : null;
  const remote = current?.remote;
  const files = current?.files ?? [];
  const searchError = current?.error;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setResult(null);
    if (!q.trim() || actionsOnly) {
      return;
    }
    // Results always belong to the current query: a failed search shows none and says it failed, and an
    // answer that arrives after the query changed is dropped.
    let live = true;
    const t = setTimeout(async () => {
      if (mode === 'files') {
        const r = await native.search.files(ownerCwd, q, { limit: 40, dirs: false }).then(
          (found) => ({ files: found.files, error: null }),
          (e: unknown) => ({ files: [], error: `Couldn't search files: ${errorText(e)}` }),
        );
        if (!live) return;
        setResult({ query: q, mode, cwd: ownerCwd, remote: null, files: r.files, error: r.error });
        return;
      }
      // the chats loaded here still match; only the harnesses' own search is missing
      const r = await searchThreads(q.trim(), 'palette').then(
        (found) => ({ found, error: null }),
        (e: unknown) => ({ found: null, error: `Couldn't search older chats: ${errorText(e)}` }),
      );
      if (!live) return;
      setResult({ query: q, mode, cwd: ownerCwd, remote: r.found, files: [], error: r.error });
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, mode, ownerCwd, actionsOnly]);

  const close = () => setState({ searchOpen: false, searchMode: 'all' });

  const entries: Entry[] = (() => {
    if (mode === 'files')
      return files.map((f) => ({
        id: f.path,
        section: 'Files',
        icon: <FileText size={15} strokeWidth={1.6} />,
        title: f.file_name,
        sub: f.path,
        run: () => openFile(`${f.root}/${f.path}`),
      }));
    const ql = query.toLowerCase();
    const local = order.map((id) => threads[id]).filter((t) => t && !t.ephemeral && !t.parentThreadId);
    // what every hit must pass, by title or by section
    const rules = {
      archived: archivedAt,
      segments,
      knownChats: threads,
      excluded: (id: string) => deletionVisibility.has(id),
      momoChats,
      botChats,
      titleOf: (thread: (typeof local)[number]) => threadTitle(thread, initialTitles),
    };
    const pool = actionsOnly
      ? []
      : mergeChatSearch({
          ...deletionVisibility.sources({ local, ...(ql ? (remote ?? {}) : {}) }),
          ...rules,
          term: ql,
          limit: ql ? 20 : 5,
        });
    const sectionName = (id: string) => sectionNameOf(sections, chatSection, id);
    // a section's name lists the chats filed in it too: never archived or deleted ones
    const filed =
      ql && !actionsOnly
        ? mergeChatSearch({ ...rules, local: local.filter((t) => sectionName(t.id)?.toLowerCase().includes(ql)), term: '', limit: 20 })
        : [];
    const found = [...pool, ...filed.filter((t) => !pool.some((hit) => hit.id === t.id))];
    const canPick = (id: string) => {
      const current = useStore.getState();
      return canSelectChatSearch(
        id,
        {
          segments: current.segments,
          knownChats: current.threads,
          archived: current.claudeArchived,
          excluded: (key) => deletionVisibility.has(key),
          momoChats: current.momoChats,
        },
        [...(remote?.codex ?? []), ...(remote?.claude ?? []), ...(remote?.sage ?? [])],
      );
    };
    const chats: Entry[] = actionsOnly
      ? []
      : found.map((t, _at, _all, project = projectForThread(t, projects)) => ({
          id: t.id,
          section: 'Chats',
          canRun: () => canPick(t.id),
          icon: <MessageSquare size={15} strokeWidth={1.6} />,
          title: threadTitle(t, initialTitles),
          sub: [project?.name, sectionName(t.id)].filter(Boolean).join(' · ') || undefined,
          subMark: project && <ProjectMark ids={[project.id]} name={project.name} />,
          run: () => {
            if (!canPick(t.id)) return;
            // a hit the window has not loaded yet (past the sidebar's pages): known, but not in the list
            if (!useStore.getState().threads[t.id]) setState({ threads: { ...useStore.getState().threads, [t.id]: t } });
            navigate({ name: 'thread', id: t.id });
          },
        }));
    // with nothing typed the first palette's three quick actions; otherwise every action, by heading
    const quick = !query && !actionsOnly;
    const toEntry = (a: PaletteAction): Entry => ({
      id: a.id,
      section: a.section === 'Chat' ? 'Chat actions' : a.section === 'Appearance' ? 'Appearance' : quick ? 'Quick actions' : 'Actions',
      icon: <Zap size={15} strokeWidth={1.6} />,
      title: a.title,
      sub: a.unavailable ?? undefined,
      right: a.shortcutId ? shortcut(a.shortcutId) : undefined,
      off: a.unavailable !== null,
      canRun: () => a.unavailable === null,
      run: a.run,
    });
    // a chat's actions without a chat show (dimmed, with why) only when asked for with '>'
    const catalog = paletteActions({
      chatId,
      pinned,
      folder,
      compactBlocked: compactWhy?.chatId === chatId ? compactWhy.why : null,
    })
      .filter((a) => actionsOnly || !a.needsChat || chatId)
      .map(toEntry);
    const actions: Entry[] = quick ? QUICK.flatMap((id) => catalog.filter((e) => e.id === id)) : catalog;
    const recent: Entry[] =
      query || actionsOnly || mode !== 'all'
        ? []
        : recents.map((text) => ({
            id: `r-${text}`,
            section: 'Recent searches',
            icon: <Clock size={15} strokeWidth={1.6} />,
            title: text,
            keepOpen: true,
            run: () => setQ(text),
            remove: () => forgetSearch(text),
          }));
    // the Issues page, and a pasted issue link straight to its issue
    const link = issuesPage && !actionsOnly ? issueLinkOf(q) : null;
    const issues: Entry[] = !issuesPage
      ? []
      : [
          ...(link
            ? [
                {
                  id: 'a-issue-link',
                  section: 'Quick actions',
                  icon: <CircleDot size={15} strokeWidth={1.6} />,
                  title: `Open ${link.ref}`,
                  run: () => {
                    openIssue(link);
                    navigate({ name: 'issues' });
                  },
                },
              ]
            : []),
          {
            id: 'a-issues',
            section: 'Quick actions',
            icon: <CircleDot size={15} strokeWidth={1.6} />,
            title: 'Issues',
            run: () => navigate({ name: 'issues' }),
          },
        ];
    const settings: Entry[] = SETTINGS.map(([id, title, icon, external]) => ({
      id: 's-' + id,
      section: 'Settings',
      icon,
      title,
      external,
      run: () => (id === 'plugins' ? navigate({ name: 'plugins' }) : navigate({ name: 'settings', section: id })),
    }));
    const filt = (e: Entry) => actionMatches(e.title, query);
    return [
      ...recent,
      ...chats,
      ...(link && !actionsOnly ? issues.slice(0, 1) : []),
      ...[...actions, ...issues.slice(link && !actionsOnly ? 1 : 0)].filter(filt),
      ...settings.filter(filt),
    ];
  })();

  // a row that can't run does nothing; a recent search fills the field; the rest close the palette first, and a search that
  // led to a result is remembered
  const pick = (en: Entry) => {
    if (en.canRun?.() === false) return;
    if (en.keepOpen) return void en.run();
    if (!actionsOnly && mode === 'all' && !en.id.startsWith('r-')) rememberSearch(q);
    close();
    en.run();
  };
  const box = useListbox(entries.length, (i) => pick(entries[i]));
  const { index: idx, setIndex: setIdx } = box;

  // Switching the palette to another mode starts over: no frame shows the last search.
  const [shownFor, setShownFor] = useState(mode);
  if (shownFor !== mode) {
    setShownFor(mode);
    setQ('');
    setIdx(0);
    setResult(null);
  }
  // focus the field when the palette opens and again when it switches mode
  useEffectOn([mode], () => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  });

  useEffect(() => {
    listRef.current?.querySelectorAll('.palette-item')[idx]?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  let lastSection = '';
  return (
    <div className="palette-backdrop" onMouseDown={close}>
      <div
        className="palette"
        onMouseDown={(e) => {
          e.stopPropagation();
          // the field keeps the keyboard wherever the palette is pressed: the arrows, Enter and Escape are heard there
          if (e.target !== inputRef.current) e.preventDefault();
        }}
      >
        <div className="palette-field">
          <Search className="palette-field-icon" size={16} strokeWidth={1.8} aria-hidden />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder={mode === 'files' ? 'Search files' : 'Search chats'}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setIdx(0);
            }}
            aria-label={mode === 'files' ? 'Search files' : 'Search chats'}
            {...box.field}
            onKeyDown={(e) => {
              if (cancelOnEscape(e, close)) return;
              // Delete forgets the selected recent search
              if (e.key === 'Delete' && !q && entries[idx]?.remove) return void entries[idx].remove?.();
              box.field.onKeyDown(e);
            }}
          />
        </div>
        <div className="palette-list" ref={listRef} id={box.listId} role="listbox" aria-label="Results">
          {searchError && (
            <div className="palette-empty" role="alert">
              {searchError}
            </div>
          )}
          {entries.length === 0 && !searchError && (
            <div className="palette-empty">{mode === 'files' && !q ? 'Type to search files' : 'No results'}</div>
          )}
          {entries.map((en, i) => {
            const head = en.section !== lastSection ? en.section : null;
            lastSection = en.section;
            return (
              <Fragment key={en.id}>
                {head && (
                  <div className="palette-section" role="presentation">
                    {head}
                  </div>
                )}
                <div role="none" className="palette-row">
                  <MenuRow
                    bare
                    className={`palette-item ${i === idx ? 'sel' : ''} ${en.off ? 'off' : ''}`}
                    {...box.option(i)}
                    onMouseMove={() => setIdx(i)}
                    aria-disabled={en.off || undefined}
                    onClick={() => pick(en)}
                  >
                    <span className="palette-icon">{en.icon}</span>
                    <span className="palette-title">{en.title}</span>
                    {en.sub && (
                      <span className="palette-sub">
                        {en.subMark}
                        {en.sub}
                      </span>
                    )}
                    {en.right && <span className="palette-right">{shortcutLabel(en.right)}</span>}
                  </MenuRow>
                  {en.remove && (
                    <button
                      type="button"
                      className="palette-remove"
                      aria-label={`Remove search ${en.title}`}
                      tabIndex={-1}
                      onClick={en.remove}
                    >
                      <X size={13} strokeWidth={1.8} />
                    </button>
                  )}
                </div>
              </Fragment>
            );
          })}
        </div>
        <div className="palette-footer" aria-hidden>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> Navigate
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          <span>
            <kbd>esc</kbd> Close
          </span>
          {mode === 'all' && (
            <span>
              <kbd>&gt;</kbd> Actions
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
