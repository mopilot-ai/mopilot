// Setup and helpers of the code navigation UI tests (tests/fileNavUI.test.ts, tests/fileNavPanels.test.ts).
import { beforeEach } from 'node:test';
import {
  act,
  calls,
  click,
  createElement,
  disk,
  editorView,
  fx,
  getState,
  key,
  lspServer,
  openWorkspaceFile,
  panel,
  preview,
  setFileDraft,
  setState,
} from './files-ui-kit.ts';
import { render, settle } from './shell-panels-kit.ts';
import { waitFor } from './waitFor.ts';

export const { native } = await import('../../src/lib/native.ts');
export const { resetFileNav, folderNav, typesElsewhere } = await import('../../src/lib/fileNav.ts');
export const { isMac } = await import('../../src/lib/platform.ts');
export const { RemoteFilePreview } = await import('../../src/components/panels/files/RemoteFiles.tsx');

export const copied: string[] = [];
Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (t: string) => void copied.push(t) } });
/** The repository each folder is in. */
export const fake = { roots: {} as Record<string, string> };
(native.git as any).info = async (dir: string) => (fake.roots[dir] ? { root: fake.roots[dir] } : null);

export const A = "import { greet } from './b';\n\nfunction start() {\n  greet();\n}\n";
export const B = 'export function greet() {}\n\nexport class Box {\n  open() {}\n}\n';

beforeEach(async () => {
  resetFileNav();
  (await import('../../src/components/panels/files/serverTrust.ts')).resetServerTrust();
  (await import('../../src/components/panels/files/editor/editorLsp.ts')).resetLanguageServers();
  copied.length = 0;
  fake.roots = {};
  disk['/repo/a.ts'] = A;
  disk['/repo/b.ts'] = B;
  fx.textSearch = async () => ({ matches: [{ path: 'b.ts' }], truncated: false });
  setState(() => ({ home: '/home/me', threads: {} }));
});

export const until = async (check: () => unknown, what: string) => {
  await waitFor(
    async () => {
      await settle(act);
      return !!check();
    },
    what,
    { timeoutMs: 3000 },
  );
};
export const button = (host: HTMLElement, label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
export const rows = (host: HTMLElement) => [...host.querySelectorAll('.file-nav-row')].map((r) => r.textContent);
export const title = (host: HTMLElement) => host.querySelector('.file-nav-title')?.textContent;
export const shown = (host: HTMLElement) => host.querySelector('.file-preview-head .file-node-name')!.textContent;
export const view = (host: HTMLElement) => editorView(host.querySelector('.file-editor')!)!;
export const caretLine = (host: HTMLElement) => view(host).state.doc.lineAt(view(host).state.selection.main.head).number;
export const put = (host: HTMLElement, needle: string, nth = 0) => {
  const text = view(host).state.doc.toString();
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
  act(() => view(host).dispatch({ selection: { anchor: at } }));
};
export const f12 = (host: HTMLElement, shiftKey = false) => key(view(host).contentDOM, { key: 'F12', code: 'F12', keyCode: 123, shiftKey });
/** Back or forward by key, pressed as a keyboard does: at whatever has the focus. */
export const walk = (back: boolean) =>
  key(
    document.activeElement!,
    isMac ? { key: '-', code: 'Minus', ctrlKey: true, shiftKey: !back } : { key: back ? 'ArrowLeft' : 'ArrowRight', altKey: true },
  );
export const open = async (path = '/repo/a.ts') => {
  act(() => openWorkspaceFile('/repo', path));
  const r = await panel();
  await until(() => r.host.querySelector('.cm-content'), 'the editor');
  return r;
};

export const item = async (host: HTMLElement, name: string) => {
  await click(host.querySelector('[title="File actions"]')!);
  await click([...host.querySelectorAll('button')].find((b) => b.textContent!.startsWith(name))!);
};

export {
  act,
  calls,
  click,
  createElement,
  disk,
  fx,
  getState,
  key,
  lspServer,
  openWorkspaceFile,
  preview,
  setFileDraft,
  setState,
  render,
  settle,
};
