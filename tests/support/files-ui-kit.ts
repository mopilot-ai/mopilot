// The Files pane's UI test setup (tests/filesWorkspaceUI.test.ts, tests/fileEditorUI.test.ts): a folder's tree and files
// on a fake disk, content search and writes answered as `fx` says, the highlighter, menus and confirm stubbed, the pane's
// width as ResizeObserver reports it, the editor's code loaded, and helpers to open, type and press keys.
import { mock, beforeEach } from 'node:test';
import './dom.ts';
import { markdownStub, one, settle, render } from './shell-panels-kit.ts';
import { popoverStubs } from './stubs.ts';
import { installNativeStub } from './ports/native.ts';
import { typeCode } from './code-editor-kit.ts';
import { fakeLanguageServer } from './fake-language-server.ts';

/** The language server a test's file talks to once `fx.lspOpen` lets one open. */
export const lspServer = fakeLanguageServer();

export const theme = { dark: false };
export const calls: unknown[][] = [];
export const tree: Record<string, { fileName: string; isDirectory: boolean }[]> = {};
export const disk: Record<string, string> = {};
/** What the next name or content search answers, whether writes succeed, the confirm's answer and the pane's width. */
export const fx = {
  nameSearch: [] as string[],
  textSearch: (async () => ({ matches: [], truncated: false })) as (cwd: string, q: string) => Promise<any>,
  writeResult: { ok: true } as { ok: boolean; error?: string },
  confirmAnswer: true,
  paneWidth: 900,
  /** while set, file reads wait for it */
  readGate: null as Promise<void> | null,
  /** what opening a language server answers */
  lspOpen: (async () => ({
    ok: false,
    reason: 'missing',
    server: { id: 'typescript', name: 'TypeScript language server', install: 'npm install -g typescript-language-server typescript' },
  })) as (root: string, lang: string) => Promise<any>,
  /** what `git blame` answers for the Blame gutter */
  blame: (async () => ({ ok: false, code: 128, stdout: '', stderr: 'fatal: not a git repository' })) as (
    cwd: string,
    args: string[],
  ) => Promise<{ ok: boolean; code: number; stdout: string; stderr: string }>,
};
const native = {
  fs: {
    readDir: async (p: string) => tree[p] ?? [],
    readText: async (p: string) => {
      calls.push(['readText', p]);
      if (fx.readGate) await fx.readGate;
      if (disk[p] === 'throw') throw new Error('EIO');
      return disk[p] ?? null;
    },
    writeText: async (p: string, text: string) => {
      calls.push(['writeText', p, text]);
      if (fx.writeResult.ok) disk[p] = text;
      return fx.writeResult;
    },
  },
  git: {
    run: (cwd: string, args: string[]) => {
      calls.push(['git', cwd, ...args]);
      return fx.blame(cwd, args);
    },
  },
  // which chats the window shows (the pane store reports it once a tab opens)
  app: { viewing: async () => undefined },
  // no language server installed, unless a test says otherwise (fx.lspOpen); one that opens speaks through lspServer
  lsp: {
    open: async (_load: string, root: string, lang: string) => {
      calls.push(['lspOpen', root, lang]);
      return fx.lspOpen(root, lang);
    },
    send: (id: string, json: string) => lspServer.native.lsp.send(id, json),
    close: async (id: string) => lspServer.native.lsp.close(id),
    onMessage: (cb: (id: string, json: string) => void) => lspServer.native.lsp.onMessage(cb),
    onEnded: (cb: (id: string, message: string) => void) => lspServer.native.lsp.onEnded(cb),
  },
  search: {
    files: async () => ({ files: fx.nameSearch.map((path) => ({ path })) }),
    text: (cwd: string, q: string, opts: unknown) => {
      calls.push(['text', cwd, q, opts]);
      return fx.textSearch(cwd, q);
    },
  },
};
installNativeStub(native);
const highlight = async (code: string) =>
  code
    .split('\n')
    .map((l) => `<span class="line" data-colored="1">${l}</span>`)
    .join('\n');
mock.module('../../src/lib/highlight.ts', {
  namedExports: { highlight, langFromPath: (p: string) => (p.endsWith('.md') ? 'markdown' : p.endsWith('.ts') ? 'typescript' : 'text') },
});
mock.module('../../src/session/open.ts', {
  namedExports: {
    openFile: () => {},
    openMessagePath: () => {},
    openPath: (p: string) => calls.push(['openPath', p]),
    revealPath: (p: string) => calls.push(['revealPath', p]),
  },
});
mock.module('../../src/session/clipboard.ts', { namedExports: { copyText: (t: string) => calls.push(['copyText', t]) } });
mock.module('../../src/components/ui/Popover.tsx', { namedExports: popoverStubs() });
mock.module('../../src/components/markdown/Markdown.tsx', { namedExports: markdownStub(theme) });
export const { createElement, act } = await import('react');
mock.module('../../src/components/panels/DiffPanel.tsx', {
  namedExports: { LangIcon: ({ path }: { path: string }) => createElement('i', { 'data-icon': path }) },
});
export const { FilesPanel, FILES_SIDE_BY_SIDE_PX } = await import('../../src/components/panels/FilesPanel.tsx');
export const { FilePreview } = await import('../../src/components/panels/files/FilePreview.tsx');
export const { editorLoader } = await import('../../src/components/panels/files/FileCode.tsx');
export const { indentUnit, textChange } = await import('../../src/components/panels/files/editor/codeEditor.ts');
// the editor's code is fetched once, as on the first file the app shows; the views then draw it at once
await editorLoader.load();
export { editorView, shownCode } from './code-editor-kit.ts';
export const { filterQuery, groupMatches } = await import('../../src/components/panels/files/FileTree.tsx');
export const { resetFilesWorkspaces, openWorkspaceFile, filesWorkspace } = await import('../../src/lib/filesWorkspace.ts');
export const { resetFileDrafts, setFileDraft, hasDraft } = await import('../../src/lib/fileDrafts.ts');
export const { get: getState, set: setState } = await import('../../src/store/core.ts');

export const scrolled: string[] = [];
(window as any).HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
  scrolled.push(this.textContent ?? '');
};
export const asked: string[] = [];
(window as any).confirm = (m: string) => (asked.push(m), fx.confirmAnswer);
export const inserted: string[] = [];
(document as any).execCommand = (cmd: string, _ui: boolean, value: string) => (inserted.push(`${cmd}:${value}`), true);
// the pane's width as its ResizeObserver reads it (fx.paneWidth: the test DOM has no layout)
(globalThis as any).ResizeObserver = class {
  cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
  }
  observe(el: HTMLElement) {
    el.getBoundingClientRect = () => ({ width: fx.paneWidth }) as DOMRect;
    this.cb();
  }
  disconnect() {}
};

beforeEach(() => {
  localStorage.clear();
  resetFilesWorkspaces();
  resetFileDrafts();
  calls.length = 0;
  scrolled.length = 0;
  asked.length = 0;
  inserted.length = 0;
  fx.confirmAnswer = true;
  fx.readGate = null;
  fx.paneWidth = 900;
  fx.writeResult = { ok: true };
  fx.textSearch = async () => ({ matches: [], truncated: false });
  fx.blame = async () => ({ ok: false, code: 128, stdout: '', stderr: 'fatal: not a git repository' });
  fx.lspOpen = (async () => ({
    ok: false,
    reason: 'missing',
    server: { id: 'typescript', name: 'TypeScript language server', install: 'npm install -g typescript-language-server typescript' },
  })) as (root: string, lang: string) => Promise<any>;
  setState((s: any) => ({ prefs: { ...s.prefs, filesWrap: false, filesBlame: false, filesTreeSide: 'left' }, toasts: [] }));
  for (const k of Object.keys(tree)) delete tree[k];
  for (const k of Object.keys(disk)) delete disk[k];
  tree['/repo'] = [
    { fileName: 'src', isDirectory: true },
    { fileName: 'a.ts', isDirectory: false },
    { fileName: 'b.ts', isDirectory: false },
  ];
  tree['/repo/src'] = [{ fileName: 'deep.ts', isDirectory: false }];
  disk['/repo/a.ts'] = 'one\ntwo\nthree';
  disk['/repo/b.ts'] = 'bee';
  disk['/repo/src/deep.ts'] = 'deep';
});

export const tabs = (host: HTMLElement) =>
  [...host.querySelectorAll('.files-tab')].map(
    (t) => `${t.querySelector('.files-tab-name > span:not(.files-tab-dirty)')!.textContent}${t.classList.contains('active') ? '*' : ''}`,
  );
export const click = async (el: Element) => act(async () => (el as HTMLElement).click());
export const key = (el: Element, init: Record<string, unknown>) =>
  act(async () => void el.dispatchEvent(new (window as any).KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
/** Types `value` over the whole text of the editor `el` is in, as the user would. */
export const type = (el: Element, value: string) => act(async () => typeCode(el, value));
export async function panel() {
  const r = await render(createElement(FilesPanel, { cwd: '/repo' }));
  await settle(act);
  return r;
}
export async function openFile(r: { host: HTMLElement }, name: string) {
  await click(one(r.host, '.files-tree .file-node', name));
  await settle(act);
}
export async function preview(path = '/repo/a.ts', extra: Record<string, unknown> = {}) {
  const r = await render(createElement(FilePreview, { path, cwd: '/repo', ...extra }));
  await settle(act);
  return r;
}
