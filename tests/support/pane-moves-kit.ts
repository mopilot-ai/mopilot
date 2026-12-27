// The fakes and drawn surfaces the terminal pane move tests share: a fake pty, xterm and store, and the drag's pointer.
import { FakeTerminal, terminalCalls as calls, terminalInstances as terms } from './terminal-ui-fake';
import { mock, beforeEach } from 'node:test';
import './dom.ts';
import { fakeStore, markdownStub, settle, render } from './shell-panels-kit.ts';
import { installNativeStub } from './ports/native.ts';
import { stubStore } from './stubs.ts';

export const store = fakeStore({ prefs: { codeFontSize: 12, keybindings: {} } });
export class FakeFit {
  fit() {}
}
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};

export const ptyListeners = new Set<(e: any) => void>();
export const ptyListener = (e: any) => ptyListeners.forEach((cb) => cb(e));
export const saved = { take: null as any, takeError: null as unknown, saveError: null as unknown, records: [] as any[] };
export const native = {
  pty: {
    onEvent: (cb: (e: any) => void) => {
      ptyListeners.add(cb);
      return () => ptyListeners.delete(cb);
    },
    spawn: async (id: string, opts: any) => {
      calls.push(['spawn', id, opts]);
    },
    write: (id: string, d: string) => calls.push(['write', id, d]),
    resize: (id: string, c: number, r: number) => calls.push(['resize', id, c, r]),
    kill: async (id: string) => {
      calls.push(['kill', id]);
    },
  },
  terminals: {
    take: async (surface: string) => {
      calls.push(['take', surface]);
      if (saved.takeError) throw saved.takeError;
      return saved.take;
    },
    save: (surface: string, record: any) => {
      if (saved.saveError) throw saved.saveError;
      saved.records.push([surface, record]);
    },
  },
};
/** the edge drag's options, driven by hand (its own frames and pointer capture are src/lib/edgeDrag.ts's tests) */
export const drags: any[] = [];
mock.module('../../src/lib/edgeDrag.ts', {
  namedExports: {
    startEdgeDrag: (_press: unknown, opts: any) => {
      drags.push(opts);
      return () => calls.push(['stop drag']);
    },
  },
});
export class FindTerminal extends FakeTerminal {
  onWriteParsed() {
    return { dispose() {} };
  }
  hasSelection() {
    return false;
  }
  clearSelection() {}
}
mock.module('@xterm/xterm', { namedExports: { Terminal: FindTerminal } });
mock.module('@xterm/addon-fit', { namedExports: { FitAddon: FakeFit } });
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
Object.assign(store.exports, { chatOf: (id: string) => id });
stubStore(store.exports);
installNativeStub(native);
mock.module('../../src/components/markdown/Markdown.tsx', { namedExports: markdownStub({ dark: true }) });
export const { createElement, act } = await import('react');
export const L = await import('../../src/lib/terminalLayout.ts');
export const H = await import('../../src/lib/terminalHandover.ts');
export const { TerminalPanel } = await import('../../src/components/panels/TerminalPanel.tsx');
export const { TerminalSplit, applyPaneAction } = await import('../../src/components/panels/TerminalSplit.tsx');
export const { paneTarget, startPaneDrag, OPEN_AFTER_MS } = await import('../../src/components/panels/paneDrag.ts');
export const { sidePaneMoves } = await import('../../src/store/terminalMoves.ts');

beforeEach(() => {
  calls.length = 0;
  terms.length = 0;
  saved.records.length = 0;
  document.body.innerHTML = '';
});

export const row = (a: any, b: any, ratio = 0.5) => ({ dir: 'row' as const, a, b, ratio });
export const col = (a: any, b: any) => ({ dir: 'column' as const, a, b, ratio: 0.5 });
export const p = L.leaf;
export const spawns = () => calls.filter((c) => c[0] === 'spawn').map((c) => c[1]);
export const kills = () => calls.filter((c) => c[0] === 'kill').map((c) => c[1]);

export const box = (el: Element, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
};
/** what the pointer is over */
export const hit = { under: null as Element | null };
document.elementFromPoint = () => hit.under;
export const pointer = (type: string, x: number, y: number) =>
  document.body.dispatchEvent(new (window as any).MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
export const press = (x: number, y: number, button = 0) => ({ button, clientX: x, clientY: y, pointerId: 1, preventDefault: () => {} });
export let captured = false;
Object.assign((window as any).HTMLElement.prototype, {
  setPointerCapture: () => {
    captured = true;
  },
  hasPointerCapture: () => captured,
  releasePointerCapture: () => {
    captured = false;
  },
});

export const fakeElement = () => {
  for (const t of terms as any[]) t.element ??= document.createElement('div');
};
export { calls, render, settle, terms };
