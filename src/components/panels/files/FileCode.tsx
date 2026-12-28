// A text file's code in the side pane, editable in place in a CodeMirror editor loaded on first use (files/editor/): its cited lines marked, find in file, go to line, word wrap and a blame gutter.
import { forwardRef, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { setFileDraft } from '../../../lib/fileDrafts';
import { useEffectOn } from '../../../lib/effects';
import { errorText } from '../../../lib/ignored';
import { FileFindBar, GoToLineBar } from './FileFind';
import { Spinner } from '../../ui/icons';
import { PreviewError } from '../PreviewStatus';
import type { BlameLine } from '../../../lib/gitBlame';
import type { CodeEditor, ServerStatus } from './editor/codeEditor';
import { FileServerStatus } from './FileServerStatus';
import { onServerTrusted } from './serverTrust';
import { QuoteSelection, useCanQuote, useQuotedRanges } from './QuoteSelection';
import type { LookupKind } from '../../../lib/codeNav';
import { takePending, typesElsewhere, useFolderNav } from '../../../lib/fileNav';

type EditorModule = typeof import('./editor/codeEditor');

/** The editor's code, fetched once on the first file shown so it stays out of the app's first paint. */
export const editorLoader = {
  module: null as EditorModule | null,
  pending: null as Promise<EditorModule> | null,
  import: (): Promise<EditorModule> => import('./editor/codeEditor'),
  load(): Promise<EditorModule> {
    this.pending ??= this.import().then(
      (m) => (this.module = m),
      (error: unknown) => {
        // a failed fetch is tried again by the next file shown, or Retry
        this.pending = null;
        throw error;
      },
    );
    return this.pending;
  },
};

export type FileCodeHandle = {
  find: () => void;
  goToLine: () => void;
  /** the editor once it is made */
  editor: () => CodeEditor | null;
};

type Props = {
  path: string;
  name: string;
  /** what an edit is made against: the draft's own base, else the file's text on disk */
  base: string;
  /** what the editor shows: the draft, else the file's text */
  text: string;
  lang: string;
  wrap: boolean;
  line?: number;
  endLine?: number;
  onSave: () => void;
  /** who last changed each line, shown beside the code (only for the file as saved, without word wrap) */
  blame?: BlameLine[] | null;
  /** the folder a language server works in */
  root: string;
  /** F12 or ⌘-click (definition) and ⇧F12 (references), at `offset` of the text shown */
  onLookup: (kind: LookupKind, offset: number) => void;
  /** a go-to-line jump from the caret's line to `line` */
  onJump: (from: { line: number; column: number }, line: number) => void;
  /** the chat the pane belongs to, which selected lines can be added to (null: the new-chat composer) */
  chatId?: string | null;
};

export const FileCode = forwardRef<FileCodeHandle, Props>(function FileCode(
  { path, name, base, text: given, lang, wrap, line, endLine, onSave, blame, root, onLookup, onJump, chatId },
  ref,
) {
  // shown and edited with \n endings, as the editor reads them; a draft keeps the file's own (fileDrafts.ts)
  const text = given.replace(/\r\n/g, '\n');
  const [module, setModule] = useState(editorLoader.module);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [find, setFind] = useState<number | null>(null);
  const [goTo, setGoTo] = useState(false);
  // a go-to-line jump marks its line in place of the cited ones
  const [jump, setJump] = useState<number | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<CodeEditor | null>(null);
  const latest = useRef({ path, base, onSave, onLookup });
  latest.current = { path, base, onSave, onLookup };
  const made = useRef<CodeEditor | null>(null);
  useImperativeHandle(
    ref,
    () => ({ find: () => setFind((k) => (k ?? 0) + 1), goToLine: () => setGoTo(true), editor: () => made.current }),
    [],
  );
  // a newly cited line or range takes the place of the last go-to-line jump
  useEffectOn([line, endLine], () => {
    setJump(null);
  });

  // fetch the editor's code unless an earlier view did; Retry (a new attempt) fetches it again after a failure
  const [attempt, setAttempt] = useState(0);
  useEffectOn([module, attempt], () => {
    if (module) return;
    let alive = true;
    editorLoader.load().then(
      (m) => alive && setModule(m),
      (error: unknown) => alive && setLoadError(errorText(error)),
    );
    return () => {
      alive = false;
    };
  });

  // one editor for the view's life: a save, a reload or an agent's write changes its text, not the editor (focus, caret,
  // undo). The text, name and wrap when it is made start it; later ones reach it below.
  const make = useEffectEvent((m: EditorModule, el: HTMLElement) =>
    m.createCodeEditor(el, {
      doc: text,
      name,
      lang,
      wrap,
      onChange: (edited) => setFileDraft(latest.current.path, latest.current.base, edited),
      onSave: () => latest.current.onSave(),
      onLookup: (kind, offset) => latest.current.onLookup(kind, offset),
    }),
  );
  useLayoutEffect(() => {
    if (!module) return;
    const created = make(module, host.current!);
    made.current = created;
    setEditor(created);
    return () => {
      made.current = null;
      created.destroy();
      setEditor(null);
    };
  }, [module]);
  useLayoutEffect(() => editor?.setText(text), [editor, text]);
  useLayoutEffect(() => editor?.setWrap(wrap), [editor, wrap]);
  useLayoutEffect(() => editor?.setBlame(blame ?? null), [editor, blame]);

  // mark the go-to line, else the cited line or range; scrolled to once per target
  const scrolledTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!editor) return;
    const [first, last] = jump ? [jump, jump] : [line ?? 0, Math.max(line ?? 0, endLine ?? 0)];
    const target = `${first}:${last}`;
    editor.markLines(first, last, scrolledTo.current !== target);
    scrolledTo.current = target;
  }, [editor, line, endLine, jump]);

  // a jump on its way to this file: taken once the editor holds its text
  const pending = useFolderNav(root).pending;
  useLayoutEffect(() => {
    if (!editor || !pending) return;
    const place = takePending(root, path);
    if (!place) return;
    if (!typesElsewhere()) editor.view.focus();
    const landed = editor.goToPlace(place.line, place.column, place.word);
    // the marking above has this line's target already, so it does not scroll again
    scrolledTo.current = `${landed}:${landed}`;
    setJump(landed);
  }, [editor, pending, path, root]);

  const canQuote = useCanQuote(chatId, null);
  const quoted = useQuotedRanges(chatId, path);
  useLayoutEffect(() => editor?.markQuoted(quoted), [editor, quoted]);

  // the language server for the file's folder; Restart (or Check again) connects anew
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [serverAttempt, setServerAttempt] = useState(0);
  // a Start pressed in another tab of the folder starts this one's server too
  const asking = useRef(false);
  asking.current = server?.kind === 'ask';
  useEffect(() => onServerTrusted(() => asking.current && setServerAttempt((n) => n + 1)), []);
  useEffectOn([editor, root, serverAttempt], () => {
    setServer(null);
    if (!editor) return;
    return editor.connectLanguageServer({ root, path }, setServer);
  });

  const go = (n: number) => {
    onJump(editor!.caret(), n);
    setGoTo(false);
    setJump(n);
    editor?.goTo(n);
  };
  /** Close a bar and give the code the keyboard back: with nothing focused no key of the view is heard. */
  const back = (close: () => void) => () => {
    close();
    editor!.view.focus();
  };
  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };

  if (loadError !== null)
    return <PreviewError message={loadError ? `Could not load the editor: ${loadError}` : 'Could not load the editor'} onRetry={retry} />;
  return (
    <>
      {find !== null && editor && <FileFindBar target={editor} version={text} focusKey={find} onClose={back(() => setFind(null))} />}
      {goTo && editor && <GoToLineBar lines={text.split('\n').length} onGo={go} onClose={back(() => setGoTo(false))} />}
      {!module && (
        <div className="center-pad">
          <Spinner size={16} />
        </div>
      )}
      <div
        ref={host}
        className={`file-preview file-editor ${wrap ? 'wrap' : ''} ${blame ? 'blamed' : ''}`}
        hidden={!module}
        onKeyDown={(e) => {
          // ⌃G: go to line, on every platform (as in editors)
          if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'g') {
            e.preventDefault();
            setGoTo(true);
          }
        }}
      />
      {canQuote && editor && (
        <QuoteSelection hostRef={host} chatId={chatId!} path={path} read={editor.selectedLines} onAdded={editor.clearSelection} />
      )}
      {server && <FileServerStatus status={server} onRestart={() => setServerAttempt((n) => n + 1)} />}
    </>
  );
});
