// The Changes pane: the turn's, uncommitted, branch, one commit's or another branch's diff, with file actions and language badges.

import { fileName } from '../../lib/paths';
import { isWin } from '../../lib/platform';
import { openAppLabel } from '../../lib/openApps';
import { copyText } from '../../session/clipboard';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import { visiblePoll } from '../../lib/visiblePoll';
import { gitPoll } from '../../lib/gitPoll';
import { useStore, toast, setPrefs } from '../../store/core';
import { localChangesSource, type ChangesSource } from '../../lib/changesSource';
import { NOT_A_REPOSITORY, snapshotOf, type ChangesSnapshot } from '../../lib/changesSnapshot';
import { diffFileText } from '../../lib/diff';
import { turnDiffReader, turnIdsOf } from '../../lib/turnDiff';
import { isTestFile } from '../../../shared/testFile.mjs';
import { ChangesHead } from './ChangesHead';
import { useChangesScope } from './useChangesScope';
import { InlineDiff, SplitDiff, type DiffFile } from '../diff/DiffView';
import { useFindingNotes } from './useFindingNotes';
import { ChangesFileHead } from './ChangesFileHead';
import { diffFingerprint, whitespaceOnly, withoutWhitespaceChanges } from '../../lib/diffReview';
import { setViewed, useViewedVersion, viewedState } from '../../lib/diffViewed';
import { FindingsWalkBar } from './FindingsWalkBar';
import { CommitBox, CommitPick } from './ChangesCommit';
import { useCommitDraft } from './commitDrafts';
import { useDiffComments } from './useDiffComments';
import { useReviewThreads } from './useReviewThreads';
import { MenuItem } from '../ui/Popover';
import { MachineNotice } from './MachineFolderNote';
import { Search, Ellipsis, Spinner, FileText, PythonLogo } from '../ui/icons';
import { relativeTime } from '../../lib/format';
import { langFromPath } from '../../lib/highlight';
import { relPath } from '../../lib/paths';
import { errorText } from '../../lib/ignored';
import { LANG_BADGES } from '../../lib/brandColors';
import { cancelOnEscape } from '../../lib/focus';
import { usePaneClosed } from '../../lib/paneClosed';

const NONE: readonly string[] = [];
const NO_FILES: DiffFile[] = [];
const NONE_HIDDEN: DiffFile[] = [];

/** Memoized: its props are two strings and a source (stable while its folder is), so a resize of the window, the sidebar
 *  or the pane does not render the whole diff again (#2049). `source` is where the folder's changes come from and its
 *  commit and discard go (default: `cwd` on this Mac); what it cannot offer, its `capabilities` say. */
export const DiffPanel = memo(function DiffPanel({
  cwd,
  threadId,
  source: given,
}: {
  cwd: string;
  threadId: string | null;
  source?: ChangesSource;
}) {
  const local = useMemo(() => localChangesSource(cwd), [cwd]);
  const source = given ?? local;
  const { comments: commentsCap, poll } = source.capabilities;
  const panel = useStore((s) => s.diffPanel);
  const turnCount = useStore((s) => (threadId ? (s.runtime[threadId]?.turns.length ?? 0) : 0));
  const lastDiff = useStore((s) => (threadId ? s.runtime[threadId]?.turns.at(-1)?.diff : undefined));
  const lastStatus = useStore((s) => (threadId ? s.runtime[threadId]?.turns.at(-1)?.status : undefined));
  const running = useStore((s) => !!(threadId && s.runtime[threadId]?.activeTurnId));
  // a file opens in the app Settings → General names; with Finder chosen, in the file's own default app
  const openDestination = useStore((s) => s.prefs.openDestination);
  const openLabel = openDestination === 'finder' ? 'Open in default app' : `Open in ${openAppLabel(openDestination)}`;
  const { scope, setScope, gone, branchGone, lastTurnOnly } = useChangesScope(source, cwd, threadId);
  // the last turn's files are the chat's own turns' unless the source reads them itself (a machine's Host does)
  const ownTurn = scope === 'turn' && !source.readTurn;
  const context = useMemo(() => ({ cwd, scope, source }), [cwd, scope, source]);
  const gitContext = useRef(context);
  gitContext.current = context;
  const mounted = useRef(true);
  const [gitSnapshot, setGitSnapshot] = useState<ChangesSnapshot | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [filter, setFilter] = useState('');
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [collapsed, setCollapsed] = useState(() => new Map<string, boolean>());
  const [showFiles, setShowFiles] = useState(true);
  // the Changes options' two toggles, kept for every chat: whitespace-only edits read as unchanged lines, test files are left out
  const showWhitespace = useStore((s) => s.prefs.changesWhitespace ?? true);
  const hideTests = useStore((s) => s.prefs.changesHideTests ?? false);
  // "Show" on the line that counts them, for the diff it was pressed on
  const [testsShownFor, setTestsShownFor] = useState<object | null>(null);
  useViewedVersion();
  const rawDiff = () => (files ?? []).map(diffFileText).join('');
  const listRef = useRef<HTMLDivElement>(null);
  const gitRequest = useRef(0);

  // read through a ref: it is made anew each render, and the pane's read must not be
  const onGone = useRef(branchGone);
  onGone.current = branchGone;
  const loadGit = useCallback(
    async (fresh = false) => {
      if (!mounted.current || gitContext.current !== context) return;
      const request = ++gitRequest.current;
      try {
        const wanted = () => request === gitRequest.current && mounted.current && gitContext.current === context;
        const read =
          scope === 'turn'
            ? await source.readTurn?.(turnIdsOf(useStore.getState().runtime[threadId ?? '']?.turns, panel.turnId), wanted)
            : await source.read(scope, fresh, wanted);
        if (!read || !wanted()) return;
        if (read.kind === 'gone') return onGone.current(scope.slice('compare:'.length));
        // a poll that read the same diff keeps the snapshot, so the pane is not rendered (and colored) again
        setGitSnapshot((previous) => snapshotOf(previous, context, cwd, read));
      } catch (error) {
        if (request === gitRequest.current && mounted.current && gitContext.current === context) {
          setGitSnapshot({ context, root: cwd, files: [], error: errorText(error), conflicted: [] });
        }
      }
    },
    [context, scope, cwd, source, threadId, panel.turnId],
  );
  // polls git (less often while no turn runs, src/lib/gitPoll.ts), and reads it again at once when the chat's last turn
  // changes, a turn starts or ends, or the pane is opened again
  const closed = usePaneClosed();
  useEffectOn([loadGit, scope, turnCount, lastDiff, lastStatus, panel, running, closed], () => {
    if (ownTurn || closed) return;
    void loadGit();
    // a commit does not change: it is read once
    if (scope.startsWith('commit:')) return () => void gitRequest.current++;
    // a source that is read when asked (poll off) has no timer
    const [key, ms] = gitPoll('diff-panel-git', running);
    const stopPoll = poll.on ? visiblePoll(key, ms, () => void loadGit(), { wake: false }) : () => undefined;
    // one fresh read when the window shows or takes focus (once, though both events arrive)
    const stopWake = visiblePoll('diff-panel-git-wake', Infinity, () => void loadGit(true));
    return () => {
      gitRequest.current++;
      stopPoll();
      stopWake();
    };
  });

  // the turns are read only for the last-turn scope; other scopes render nothing for a streamed frame.
  // The reader keeps each turn's files until that turn's diff (or its applied edits) changes, so a streamed
  // frame elsewhere in the chat does not re-parse and re-color the diff the person is commenting on.
  const turns = useStore((s) => (scope === 'turn' && threadId ? s.runtime[threadId]?.turns : undefined));
  const [reader] = useState(turnDiffReader);
  const moved = useStore((s) => s.chatMoved[threadId ?? '']);
  // the folder the shown turn ran in: the chat's, unless the chat moved after it
  const [turnFiles, turnCwd] = useMemo(() => {
    let folder = cwd;
    const read = ownTurn ? reader(turns ?? [], panel.turnId, cwd, moved, (ran) => (folder = ran)) : NO_FILES;
    return [read, folder];
  }, [ownTurn, turns, panel.turnId, cwd, moved, reader]);

  const snapshot = gitSnapshot?.context === context ? gitSnapshot : null;
  const gitError = snapshot?.error ?? null;
  const files = ownTurn ? turnFiles : (snapshot?.files ?? null);
  const fileCwd = ownTurn ? turnCwd : (snapshot?.root ?? cwd);
  // the finish button stays once everything is committed: the push and the pull request come after it
  const finishCap = source.capabilities.finish;
  const finish = finishCap?.on && threadId && !gitError ? { chatId: threadId, cwd: fileCwd } : undefined;
  const commitDraft = useCommitDraft(source.keyOf(fileCwd));
  // files in conflict are not committed: they are marked, left unticked, and the commit waits for them
  const conflicted = scope === 'turn' ? NONE : (snapshot?.conflicted ?? NONE);
  // judged inside the folder: a turn's paths are whole ones, and the folders above the project are not its tests
  const isTest = useCallback((path: string) => isTestFile(relPath(path, fileCwd)), [fileCwd]);
  // test files left out are not committed, discarded or counted: the pane acts on what it shows
  const testsShown = testsShownFor === context;
  const tests = useMemo(
    () => (hideTests ? (files ?? []).filter((f) => isTest(f.path) && (!f.oldPath || isTest(f.oldPath))) : []),
    [files, hideTests, isTest],
  );
  const hidden = testsShown ? NONE_HIDDEN : tests;
  const listed = hidden.length ? files!.filter((f) => !hidden.includes(f)) : files;
  const shown = (listed ?? []).filter((f) => !filter || f.path.toLowerCase().includes(filter.toLowerCase()));
  // a file as the pane draws and counts it
  const drawn = (f: DiffFile) => (showWhitespace ? f : withoutWhitespaceChanges(f));
  const counted = listed && listed.map(drawn);
  // one commit is history: it is read, never discarded or commented on
  const oneCommit = scope.startsWith('commit:');
  // said only of what a discard takes: the one file, or all of them
  const alsoHidden = (taken: DiffFile[]) =>
    !showWhitespace && taken.some((f) => withoutWhitespaceChanges(f) !== f) ? ' Hidden whitespace changes are discarded too.' : '';
  const reviewKey = JSON.stringify([
    source.keyOf(fileCwd),
    scope,
    scope === 'turn' ? threadId : null,
    scope === 'turn' ? (panel.turnId ?? turns?.at(-1)?.id) : null,
  ]);
  const viewedOf = (f: DiffFile) => (f.binary && !f.binaryVersion ? null : viewedState(reviewKey, f.path, diffFingerprint(f)));
  // a file the user folded or unfolded stays so; else a file marked Viewed (and unchanged since) is folded
  const isFolded = (f: DiffFile) => collapsed.get(f.path) ?? viewedOf(f) === 'viewed';
  const anyCollapsed = shown.some(isFolded);

  const jump = useCallback(
    (path: string) =>
      listRef.current?.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
    [],
  );
  // a review's findings under their lines; the one in focus unfolds its file
  const reveal = useCallback(
    (path: string) => {
      if (isTest(path)) setTestsShownFor(context);
      setCollapsed((c) => (c.get(path) === false ? c : new Map(c).set(path, false)));
    },
    [context, isTest],
  );
  // a source whose folder is not on this Mac has no review findings, comments or pull request threads to show
  const comments = commentsCap.on && !oneCommit;
  const { notesFor } = useFindingNotes({ chatId: comments ? threadId : null, scope, files, fileCwd, listRef, reveal });
  const { commentingFor, commentNotesFor } = useDiffComments(threadId, fileCwd);
  const reviews = useReviewThreads({
    enabled: comments,
    chatId: threadId,
    cwd: fileCwd,
    scope,
    files,
    listRef,
    reveal,
    clearFilter: () => setFilter(''),
  });
  const notes = (f: DiffFile) => (comments ? [...notesFor(f), ...commentNotesFor(f), ...reviews.notesFor(f)] : []);
  const commenting = (f: DiffFile, raw: DiffFile) => (comments ? { ...commentingFor(f), onPost: reviews.onPostFor(raw) } : undefined);
  useEffect(() => {
    if (!panel.file || !files) return;
    const selected = files.find((file) => relPath(file.path, fileCwd) === relPath(panel.file as string, fileCwd));
    if (!selected) return;
    if (isTest(selected.path)) setTestsShownFor(context);
    const timer = setTimeout(() => jump(selected.path), 50);
    return () => clearTimeout(timer);
  }, [panel.file, files, fileCwd, jump, context, isTest]);

  const discard = async (f: DiffFile) => {
    if (!confirm(`Discard all changes to ${f.path}${source.where}?${alsoHidden([f])} This cannot be undone.`)) return;
    try {
      const result = await source.discard(fileCwd, f.path);
      if (!mounted.current || gitContext.current !== context) return;
      if (!result.ok) toast(source.discardFailure(f.path, result), 'error');
    } catch (error) {
      if (mounted.current && gitContext.current === context) toast(errorText(error), 'error');
    } finally {
      void loadGit(true);
    }
  };

  return (
    <div className="changes-pane cp-review-layout">
      <ChangesHead
        source={source}
        scope={scope}
        setScope={setScope}
        inThread={!!threadId}
        lastTurnOnly={lastTurnOnly}
        files={counted}
        fileCwd={fileCwd}
        view={{ wrap, split, showFiles, setWrap, setSplit, setShowFiles }}
        anyCollapsed={anyCollapsed}
        onRefresh={() => {
          if (ownTurn) return;
          void loadGit(true);
          reviews.refresh();
        }}
        onToggleAll={() => setCollapsed(new Map(shown.map((f) => [f.path, !anyCollapsed])))}
        onJump={jump}
        langIcon={(path) => <LangIcon path={path} />}
      >
        <MenuItem onSelect={() => copyText(rawDiff(), 'Copied diff')}>Copy diff</MenuItem>
        <MenuItem checked={!showWhitespace} onSelect={() => setPrefs({ changesWhitespace: !showWhitespace })}>
          Hide whitespace changes
        </MenuItem>
        <MenuItem checked={hideTests} onSelect={() => setPrefs({ changesHideTests: !hideTests })}>
          Hide test files
        </MenuItem>
        {!lastTurnOnly && <MenuItem onSelect={() => setScope('uncommitted')}>Show uncommitted changes</MenuItem>}
        {!lastTurnOnly && <MenuItem onSelect={() => setScope('branch')}>Show branch changes</MenuItem>}
        {/* it would discard hidden files unseen, so it waits until they are shown */}
        {scope !== 'turn' && !oneCommit && !hidden.length && files && files.length > 0 && !gitError && (
          <MenuItem
            danger
            onSelect={async () => {
              if (!confirm(`Discard all uncommitted changes${source.where}?${alsoHidden(files)} This cannot be undone.`)) return;
              try {
                const result = await source.discard(fileCwd, null);
                if (!mounted.current || gitContext.current !== context) return;
                if (!result.ok) toast(source.discardFailure(null, result), 'error');
              } catch (error) {
                if (mounted.current && gitContext.current === context) toast(errorText(error), 'error');
              } finally {
                void loadGit(true);
              }
            }}
          >
            Discard all changes
          </MenuItem>
        )}
      </ChangesHead>
      {gone && (
        <div className="cp-hidden-tests" role="status">
          {gone}
        </div>
      )}
      <FindingsWalkBar chatId={comments ? threadId : null} />
      {reviews.bar}
      <div className="cp-body">
        <div className={`cp-diffs ${wrap ? 'wrap' : ''}`} ref={listRef}>
          {reviews.extra}
          {snapshot?.commit && (
            <div className="cp-commit-message">
              <strong>{snapshot.commit.subject}</strong>
              <div className="cp-commit-meta">
                {snapshot.commit.short} · {snapshot.commit.author} · {relativeTime(snapshot.commit.at)}
                {snapshot.commit.merge && ' · Merge commit: changes against its first parent'}
              </div>
              {snapshot.commit.body && <pre>{snapshot.commit.body}</pre>}
            </div>
          )}
          {!files && (
            <div className="center-pad">
              <Spinner size={16} />
            </div>
          )}
          {!ownTurn && snapshot?.notice && <MachineNotice text={snapshot.notice.text} hostId={snapshot.notice.hostId} />}
          {!ownTurn && gitError && (
            <div className="empty-state" role={gitError === NOT_A_REPOSITORY ? undefined : 'alert'}>
              {gitError}
            </div>
          )}
          {files && files.length === 0 && !(!ownTurn && (gitError || snapshot?.notice)) && (
            <div className="empty-state">{scope === 'turn' ? 'No changes in this turn' : 'No changes'}</div>
          )}
          {filter && !shown.length && !!listed?.length && <div className="empty-state">No files match</div>}
          {shown.map((raw) => {
            const f = drawn(raw);
            const viewed = viewedOf(raw);
            const folded = isFolded(raw);
            const toggle = () => setCollapsed((c) => new Map(c).set(f.path, !folded));
            return (
              <section key={f.path} data-path={f.path} className="cp-file">
                <ChangesFileHead
                  conflicted={conflicted.includes(raw.path)}
                  file={f}
                  cwd={fileCwd}
                  source={source}
                  chatId={threadId}
                  expanded={!folded}
                  viewed={viewed}
                  whitespaceOnly={!showWhitespace && whitespaceOnly(raw)}
                  openLabel={openLabel}
                  onToggle={toggle}
                  onViewed={(on) => {
                    setViewed(reviewKey, raw.path, on ? diffFingerprint(raw) : null);
                    // marking folds the file away; unmarking opens it again
                    setCollapsed((c) => {
                      const next = new Map(c);
                      if (on) next.delete(f.path);
                      else next.set(f.path, false);
                      return next;
                    });
                  }}
                  onDiscard={scope !== 'turn' && !oneCommit ? () => discard(raw) : undefined}
                />
                {!folded &&
                  (split ? (
                    <SplitDiff file={f} notes={notes(f)} commenting={f === raw ? commenting(f, raw) : undefined} />
                  ) : (
                    <InlineDiff
                      file={f}
                      cwd={fileCwd}
                      maxHeight={100000}
                      bare
                      notes={notes(f)}
                      commenting={f === raw ? commenting(f, raw) : undefined}
                    />
                  ))}
              </section>
            );
          })}
          {!ownTurn && snapshot?.cut && <MachineNotice text={snapshot.cut} />}
          {hidden.length > 0 && (
            <div className="cp-hidden-tests">
              {hidden.length === 1 ? '1 test file hidden' : `${hidden.length} test files hidden`}
              <button className="btn sm" onClick={() => setTestsShownFor(context)}>
                Show
              </button>
            </div>
          )}
        </div>
        <aside className="cp-files" hidden={!showFiles}>
          <div className="cp-filter">
            <Search size={15} strokeWidth={1.7} />
            <input
              placeholder="Filter files..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              // Escape clears the filter first; with nothing typed it is the app's own
              onKeyDown={(e) => filter && cancelOnEscape(e, () => setFilter(''))}
            />
          </div>
          {shown.map(drawn).map((f, i) => (
            <div key={f.path} className="cp-file-line">
              {scope === 'uncommitted' && <CommitPick draft={commitDraft} path={f.path} conflicted={conflicted.includes(f.path)} />}
              <button
                className={`cp-file-row ${viewedOf(shown[i]) === 'viewed' ? 'viewed' : ''}`}
                onClick={() => jump(f.path)}
                title={f.path}
              >
                <LangIcon path={f.path} />
                <span className="cp-file-row-name">{fileName(f.path, isWin)}</span>
                <span className="diff-stat">
                  {f.added > 0 && <span className="plus">+{f.added}</span>} {f.removed > 0 && <span className="minus">-{f.removed}</span>}
                </span>
              </button>
            </div>
          ))}
          {scope === 'uncommitted' && files && (files.length > 0 || finish) && (
            <CommitBox
              key={`${threadId} ${source.keyOf(fileCwd)}`}
              commit={(message, picked) => source.commit(fileCwd, message, picked)}
              files={listed!}
              hidden={new Set(hidden.map((f) => f.path)).size}
              draft={commitDraft}
              conflicted={conflicted}
              finish={finish}
              commitOnly={finishCap && !finishCap.on ? finishCap.reason : undefined}
              live={() => mounted.current && gitContext.current === context}
              done={() => void loadGit(true)}
            />
          )}
        </aside>
      </div>
    </div>
  );
});

/** Tiny colored language badge, like the official file icons. */
export function LangIcon({ path }: { path: string }) {
  const lang = langFromPath(path);
  if (lang === 'python')
    return (
      <span className="lang-icon logo">
        <PythonLogo size={16} />
      </span>
    );
  const m = LANG_BADGES[lang];
  if (!m) return <FileText size={15} strokeWidth={1.6} className="lang-icon plain" />;
  return (
    <span className="lang-icon" style={{ background: m[0] }}>
      {m[1]}
    </span>
  );
}

export { Ellipsis };
