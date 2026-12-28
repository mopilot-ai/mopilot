// A file shown in the side pane (a Files tab or a file a reply cites): image, media, document, table, HTML and Markdown previews, and its source, editable in place, with Save and Discard.

import { dirname, fileName, relPath } from '../../../lib/paths';
import { isWin } from '../../../lib/platform';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { langFromPath } from '../../../lib/highlight';
import { confirmDiscard, hasDraft, saveFileDraft, setFileDraft, useFileDraft } from '../../../lib/fileDrafts';
import { Markdown, useResolvedDark } from '../../markdown/Markdown';
import { Ellipsis, ExternalLink, GitCommitHorizontal, RotateCw, Search, Spinner, WrapText } from '../../ui/icons';
import { LangIcon } from '../DiffPanel';
import { openPath } from '../../../session/open';
import { useFileMenu } from '../../ui/FileMenu';
import { MenuItem } from '../../ui/Popover';
import { errorText } from '../../../lib/ignored';
import { visiblePoll } from '../../../lib/visiblePoll';
import { useEffectOn } from '../../../lib/effects';
import { setPrefs, toast, useStore } from '../../../store/core';
import { FileImagePreview } from '../FileImagePreview';
import { filePreviewKind, isBinaryPreviewPath, previewExtension } from '../../../../shared/filePreview.mjs';
import { NO_FOCUS } from '../../../../shared/framePage.mjs';
import { FileMediaPreview } from '../FileMediaPreview';
import { FileDocumentPreview } from '../FileDocumentPreview';
import { PreviewError, PreviewLoading } from '../PreviewStatus';
import { PreviewTable } from '../PreviewTable';
import { delimitedSheet } from '../../../lib/previewTables';
import { previewDocument } from '../../../lib/visualization';
import { useLocalAssets } from '../../../lib/previewAssets';
import { FileCode, type FileCodeHandle } from './FileCode';
import { useBlame } from './FileBlame';
import { useFileNav } from './useFileNav';
import { useFolderNav } from '../../../lib/fileNav';
import type { BlameLine } from '../../../lib/gitBlame';
import { PreviewSwap } from '../PreviewSwap';
import { FileCanvasPreview } from '../FileCanvasPreview';
import { usePaneClosed } from '../../../lib/paneClosed';
import { previewViews } from '../previewViews';
import { isLargeNotebook, LARGE_WATCH_MS, textLimit } from './previewLimits';

/** The blame gutter's rows while an edit is unsaved: one list, so typing doesn't draw the gutter again. */
const NO_LINES: BlameLine[] = [];

/** How often a shown file is read again while the window shows. */
export const FILE_WATCH_MS = 2000;
/** How often a file behind a closed pane is read, where its text must stay noted and no turn runs. */
export const CLOSED_FILE_WATCH_MS = 30_000;

export type FilePreviewProps = {
  path: string;
  cwd: string;
  line?: number;
  endLine?: number;
  /** a new value scrolls to the cited lines again (the same line asked for twice) */
  seq?: number;
  /** Completed writes refresh this exact path while preserving its last valid preview. */
  revision?: string;
  /** shows another file, for a jump into it; without it the file opens as a tab of the side pane */
  onNavigate?: (path: string) => void;
  /** shows the file in the Files pane's tree ("Reveal in file tree") */
  onReveal?: () => void;
  /**
   * The shown file was deleted (missing on two reads in a row, with no unsaved edit): its tab closes, or shows the same
   * text elsewhere (src/store/fileTabMainCopy.ts). Called on every further read that misses it.
   */
  onGone?: () => void;
  /** Each read that shows the file's text, with that text. */
  onShown?: (text: string) => void;
  /**
   * Set for a tab whose `onShown` must keep up while the pane is closed: it is read then too, every FILE_WATCH_MS while
   * its chat's turn runs ('often'), else every CLOSED_FILE_WATCH_MS ('seldom'). Without it a closed pane reads nothing.
   */
  whileClosed?: 'often' | 'seldom';
  /** the chat the pane belongs to (null: the new-chat composer), for "Add to chat" */
  chatId?: string | null;
};

/** Reads in a row that find a once-shown file missing before it counts as deleted: a delete-then-write save passes. */
export const GONE_READS = 2;
/**
 * Paths a preview found on disk in this window: a tab shown again after its file was deleted while hidden closes too,
 * while a citation to a path that never existed stays open to say so.
 */
const seenFiles = new Set<string>();

export function FilePreview(props: FilePreviewProps) {
  return <FilePreviewContent key={props.path} {...props} />;
}

function FilePreviewContent({
  path,
  cwd,
  line,
  endLine,
  seq,
  revision,
  onReveal,
  onGone,
  onShown,
  whileClosed,
  chatId,
  onNavigate,
}: FilePreviewProps) {
  const dark = useResolvedDark();
  const lang = langFromPath(path);
  const kind = filePreviewKind(path);
  const isMarkdown = lang === 'markdown';
  const isRendered = isMarkdown || kind === 'html' || kind === 'table' || kind === 'canvas' || kind === 'notebook';
  const View = previewViews[kind];
  const externalContent = kind === 'image' || kind === 'audio' || kind === 'video' || isBinaryPreviewPath(path);
  const wrap = useStore((s) => !!s.prefs.filesWrap);
  // blame and word wrap take turns: the gutter's commit runs read best one row per line
  const blameOn = useStore((s) => !!s.prefs.filesBlame) && !wrap;
  const { draft, saving } = useFileDraft(path);
  const [attempt, setAttempt] = useState(0);
  const previewRevision = attempt ? `${revision ?? ''}:reload${attempt}` : revision;
  const [sourceRevision, setSourceRevision] = useState(revision);
  const [source, setSource] = useState<string | null>(null);
  // A cited source line opens in source mode so it can still be highlighted and scrolled into view. Another file or
  // line picks its mode again while rendering, so its first frame (and first highlight) is already in that mode.
  const cited = !!line && line > 0;
  const [showSource, setShowSource] = useState(cited);
  const [modeFor, setModeFor] = useState({ path, line, endLine, seq });
  if (modeFor.path !== path || modeFor.line !== line || modeFor.endLine !== endLine || modeFor.seq !== seq) {
    setModeFor({ path, line, endLine, seq });
    if (cited) setShowSource(true);
  }
  // a large notebook is shown as cells only: its source is too long for the code view
  const [large, setLarge] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // each read of an HTML file reads the stylesheets and images it inlines again too, so edits to them show
  const [reads, setReads] = useState(0);
  const code = useRef<FileCodeHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const readEpoch = useRef(0);
  const pendingRead = useRef(false);
  const alive = useRef(true);
  // how many reads in a row found a once-seen file missing
  const missing = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const reread = async () => {
    if (!alive.current) return;
    const epoch = ++readEpoch.current;
    pendingRead.current = true;
    try {
      const text = await native.fs.readText(path);
      if (!alive.current || readEpoch.current !== epoch) return;
      // null is main's answer for a path with no file (electron/app/ipc/files.cjs)
      if (text == null) {
        if (!seenFiles.has(path)) return setErr('This file doesn’t exist');
        // an unsaved edit keeps its tab: closing would lose it without asking (read now: one may start during the read)
        if (++missing.current >= GONE_READS && onGone && !hasDraft(path)) return onGone();
        return setErr('This file was deleted');
      }
      missing.current = 0;
      seenFiles.add(path);
      if (text.includes('\0')) return setErr('This file can’t be previewed');
      if (text.length > textLimit(kind)) return setErr('File is too large to preview');
      setLarge(isLargeNotebook(kind, text));
      onShown?.(text);
      setSource(text);
      setSourceRevision(previewRevision);
      if (kind === 'html') setReads((n) => n + 1);
      setErr(null);
    } catch (error) {
      if (alive.current && readEpoch.current === epoch) setErr(errorText(error ?? '') || 'Could not read file');
    } finally {
      if (readEpoch.current === epoch) pendingRead.current = false;
    }
  };
  const readLatest = useRef(reread);
  readLatest.current = reread;
  // a closed pane reads nothing; opening it reads once, and the text, an unsaved edit and the editor stay as they were
  const closed = usePaneClosed();
  useEffectOn([externalContent, revision, attempt, closed], () => {
    if (externalContent || closed) return;
    void reread();
    return () => {
      ++readEpoch.current;
    };
  });
  // Polling never supersedes an in-flight explicit read; a new published revision does.
  const seldom = whileClosed === 'seldom' ? CLOSED_FILE_WATCH_MS : 0;
  const every = !closed || whileClosed === 'often' ? (large ? LARGE_WATCH_MS : FILE_WATCH_MS) : seldom;
  useEffectOn([externalContent, every], () => {
    if (externalContent || !every) return;
    const read = () => {
      if (!pendingRead.current) void readLatest.current();
    };
    // behind a closed pane a new wait reads first: a turn's last writes are noted as it ends
    if (closed) read();
    return visiblePoll(`file-view-watch:${every}`, every, read);
  });
  // ⌘F with focus in this file (src/session/appShortcuts.ts sends it here instead of the chat's find)
  useEffect(() => {
    const el = root.current;
    const onFind = () => code.current?.find();
    el?.addEventListener('find-in-file', onFind);
    return () => el?.removeEventListener('find-in-file', onFind);
  }, []);

  const text = draft?.text ?? source;
  const sourceShown = showSource && !large;
  const html = useLocalAssets(kind === 'html' && !sourceShown ? text : null, path, { refresh: reads, tag: sourceRevision });
  const codeShown = source != null && !externalContent && (!isRendered || sourceShown);
  // read for the file as saved; an unsaved edit moves lines, so the gutter waits for the save
  const blame = useBlame(path, blameOn && codeShown, source);
  // a draft begun from other text than the file now holds: an agent or another app wrote it meanwhile
  const stale = !!draft && source != null && draft.base !== source;
  const save = () =>
    void saveFileDraft(path).then(
      (result) => {
        if (result === 'saved') void readLatest.current();
      },
      (e) => toast(`Couldn't save ${fileName(path, isWin)}: ${errorText(e)}`, 'error'),
    );
  // the pane store is read only for a jump: the view itself needs none of it
  const openTab = (p: string) =>
    void import('../../../store/panes').then((m) => m.openPaneTab('file', { path: p, cwd, title: fileName(p, isWin) }));
  const nav = useFileNav({
    root,
    path,
    cwd,
    text,
    code,
    codeShown,
    external: externalContent,
    chatId,
    showSource: () => setShowSource(true),
    onNavigate: onNavigate ?? openTab,
  });
  // a jump to a line of a file shown rendered reads its source
  const jumpingHere = useFolderNav(cwd).pending?.path === path;
  if (jumpingHere && isRendered && !showSource) setShowSource(true);
  // The file jumped from took the keyboard with it, and this one's editor comes only once the file is read: until then
  // the view holds it, so a quick second Back or Forward is heard. One who has gone elsewhere is left there.
  useLayoutEffect(() => {
    if (jumpingHere && document.activeElement === document.body) root.current!.focus({ preventScroll: true });
  }, [jumpingHere]);
  const menu = useFileMenu(path, {
    extra: (
      <>
        {nav.lookupItems}
        {codeShown && <MenuItem onSelect={() => code.current?.goToLine()}>Go to line…</MenuItem>}
        {nav.historyItem}
        {onReveal && <MenuItem onSelect={onReveal}>Reveal in file tree</MenuItem>}
      </>
    ),
  });
  return (
    <div ref={root} className="files-pane file-view" tabIndex={-1} onKeyDownCapture={nav.onKeyDown}>
      <div className="file-preview-head">
        <LangIcon path={path} />
        <span className="file-node-name" title={path}>
          {relPath(path, cwd)}
        </span>
        {draft && (
          <>
            <span className="file-dirty" role="status">
              Unsaved changes
            </span>
            <button className="btn-pill" disabled={saving} onClick={() => confirmDiscard([path])}>
              Discard
            </button>
            <button className="btn-pill primary" disabled={saving} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
        {isRendered && (
          <button
            className="btn-pill file-preview-toggle"
            disabled={source == null || large}
            aria-pressed={sourceShown}
            onClick={() => setShowSource((v) => !v)}
          >
            {sourceShown ? 'View rendered' : 'View source'}
          </button>
        )}
        {nav.buttons}
        {codeShown && (
          <>
            <button className="cp-tool" onClick={() => code.current?.find()} aria-label="Find in file" title="Find in file">
              <Search size={14} />
            </button>
            <button
              className={`cp-tool ${wrap ? 'on' : ''}`}
              onClick={() => setPrefs(wrap ? { filesWrap: false } : { filesWrap: true, filesBlame: false })}
              aria-label="Word wrap"
              aria-pressed={wrap}
              title="Word wrap"
            >
              <WrapText size={14} />
            </button>
            <button
              className={`cp-tool ${blameOn ? 'on' : ''}`}
              onClick={() => setPrefs(blameOn ? { filesBlame: false } : { filesBlame: true, filesWrap: false })}
              aria-label="Blame"
              aria-pressed={blameOn}
              title={
                blame && 'error' in blame
                  ? `Blame: ${blame.error}`
                  : blameOn && draft
                    ? 'Blame shows after you save'
                    : 'Blame: who last changed each line'
              }
            >
              <GitCommitHorizontal size={14} />
            </button>
          </>
        )}
        <button className="cp-tool" onClick={() => openPath(path)} aria-label="Open file">
          <ExternalLink size={14} />
        </button>
        <button className="cp-tool" onClick={() => setAttempt((n) => n + 1)} aria-label="Refresh preview">
          <RotateCw size={14} />
        </button>
        <button className="cp-tool" title="File actions" {...menu.trigger}>
          <Ellipsis size={15} />
        </button>
        {menu.menu}
      </div>
      {nav.panel}
      {stale && (
        <div className="file-stale" role="alert">
          <span>This file changed since you started editing it.</span>
          <button className="btn-pill" onClick={() => confirmDiscard([path]) && setAttempt((n) => n + 1)}>
            Reload
          </button>
          <button className="btn-pill" onClick={() => setFileDraft(path, source!, draft!.text)}>
            Keep my edits
          </button>
        </div>
      )}
      {err && source != null && (
        <PreviewError message={`${err}. Showing the last readable version.`} onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {kind === 'image' ? (
        <PreviewSwap revision={previewRevision}>{(ready) => <FileImagePreview path={path} {...ready} />}</PreviewSwap>
      ) : kind === 'audio' || kind === 'video' ? (
        <PreviewSwap revision={previewRevision}>{(ready) => <FileMediaPreview path={path} kind={kind} {...ready} />}</PreviewSwap>
      ) : View && externalContent ? (
        <Suspense fallback={<PreviewLoading />}>
          <View path={path} revision={previewRevision} text={null} onRetry={() => setAttempt((n) => n + 1)} />
        </Suspense>
      ) : isBinaryPreviewPath(path) ? (
        <PreviewSwap revision={previewRevision}>{(ready) => <FileDocumentPreview path={path} {...ready} />}</PreviewSwap>
      ) : err && source == null ? (
        <PreviewError message={err} onRetry={() => setAttempt((n) => n + 1)} />
      ) : source == null || text == null || (kind === 'html' && !sourceShown && html == null) ? (
        <div className="center-pad">
          <Spinner size={16} />
        </div>
      ) : kind === 'html' && !sourceShown ? (
        <PreviewSwap value={html!.html} revision={html!.tag}>
          {({ value, onReady, onFailure }) => (
            <iframe
              className="file-document-frame"
              title="HTML preview"
              sandbox="allow-scripts"
              allow={NO_FOCUS}
              referrerPolicy="no-referrer"
              srcDoc={previewDocument(value!, dark)}
              onLoad={onReady}
              onError={onFailure}
            />
          )}
        </PreviewSwap>
      ) : kind === 'canvas' && !sourceShown ? (
        <PreviewSwap value={text} revision={previewRevision}>
          {({ value, ...ready }) => <FileCanvasPreview source={value!} path={path} cwd={cwd} dark={dark} {...ready} />}
        </PreviewSwap>
      ) : kind === 'table' && !sourceShown ? (
        <DelimitedPreview key={`${path}:${attempt}`} source={text} path={path} onRetry={() => setAttempt((n) => n + 1)} />
      ) : View && !sourceShown ? (
        <Suspense fallback={<PreviewLoading />}>
          <View path={path} text={text} onRetry={() => setAttempt((n) => n + 1)} />
        </Suspense>
      ) : isMarkdown && !sourceShown ? (
        <div className="file-markdown-preview">
          <Markdown text={text} cwd={dirname(path)} />
        </div>
      ) : (
        <FileCode
          chatId={chatId}
          key={seq}
          ref={code}
          path={path}
          name={fileName(path, isWin)}
          base={draft?.base ?? source}
          text={text}
          lang={lang}
          wrap={wrap}
          line={line}
          endLine={endLine}
          onSave={save}
          // while an edit is unsaved its lines have moved: the column stays, blank, so the code doesn't jump
          blame={blame && 'lines' in blame ? (draft ? NO_LINES : blame.lines) : null}
          root={cwd}
          onLookup={nav.lookup}
          onJump={nav.jumped}
        />
      )}
    </div>
  );
}

function DelimitedPreview({ source, path, onRetry }: { source: string; path: string; onRetry: () => void }) {
  try {
    return <PreviewTable sheets={[delimitedSheet(source, previewExtension(path) === 'tsv' ? '\t' : ',')]} />;
  } catch {
    return <PreviewError message="Could not read the table. A quoted field may be incomplete." onRetry={onRetry} />;
  }
}
