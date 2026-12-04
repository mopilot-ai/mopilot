// src/components/harness/InstallLines.tsx: the install output pane is as tall as what the install printed, between a few lines and a cap.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/pages-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h, act } = await import('react');
const terminalHooks: any[] = [];
installNativeStub({
  codex: {},
  harnessRuns: {
    start: async () => ({ ok: true }),
    stop: async () => undefined,
    dismiss: async () => undefined,
    find: async () => null,
    onData: () => () => undefined,
    attach: async () => null,
    write: () => undefined,
    resize: () => undefined,
  },
});
stubStore({
  connect: async () => undefined,
  toast: () => undefined,
  useStore: (sel: (s: any) => unknown) => sel({ prefs: { codeFontSize: 12 } }),
});
mock.module('../src/session/harness/claude.ts', {
  namedExports: { detectClaude: async () => undefined, recheckClaude: async () => undefined },
});
mock.module('../src/session/harness/acp.ts', { namedExports: { recheckBasic: async () => undefined } });
mock.module('../src/lib/platform.ts', { namedExports: { platform: 'darwin' } });
mock.module('../src/session/clipboard.ts', { namedExports: { copyText: () => undefined } });
mock.module('../src/session/open.ts', { namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => undefined } });
mock.module('../src/components/panels/TerminalPanel.tsx', {
  namedExports: {
    TermView: ({ tab, onTerminal }: any) => {
      terminalHooks.push(onTerminal);
      return h('div', { 'data-term': tab.id });
    },
  },
});
const { InstallLines, usedRows, outputHeight, MIN_OUTPUT_ROWS, MAX_OUTPUT_ROWS } = await import(
  '../src/components/harness/InstallLines.tsx'
);
const { useHarnessRuns } = await import('../src/session/harness/harnessRuns.ts');

/** A terminal buffer holding `printed` lines of text, and the watchers of its writes. */
const fakeTerminal = (printed: number) => {
  const written: (() => void)[] = [];
  const active = {
    length: 24,
    baseY: 0,
    cursorY: printed,
    getLine: (i: number) => ({ translateToString: (): string => (i < printed ? 'line' : '') }),
  };
  const term: any = {
    buffer: { active },
    onWriteParsed: (fn: () => void) => (written.push(fn), { dispose: () => void (written.length = 0) }),
  };
  return { term, active, written };
};
const run = {
  id: 'r1',
  kind: 'acp:qwen',
  purpose: 'install',
  via: 'brew',
  command: 'brew install qwen-code',
  group: 'brew',
  state: 'running',
  code: null,
  stopped: false,
  checked: false,
  startedAt: Date.now(),
  endedAt: null,
};

test('the output height follows the lines printed, between a few lines and a cap', () => {
  assert.equal(usedRows(fakeTerminal(5).term), 6, 'the cursor line counts');
  assert.equal(usedRows({ buffer: { active: { length: 1, baseY: 0, cursorY: 0, getLine: () => undefined } } } as any), 1);
  assert.ok(outputHeight(0) < outputHeight(6) && outputHeight(6) < outputHeight(99));
  assert.equal(outputHeight(99), outputHeight(MAX_OUTPUT_ROWS));
  assert.equal(outputHeight(1), outputHeight(MIN_OUTPUT_ROWS));
});

test('the pane grows with the output of a run, and stops watching when its terminal goes', async () => {
  await act(async () => useHarnessRuns.setState({ runs: [run] as any, tools: { npm: true, brew: true, npmWritable: true }, settled: {} }));
  const item = { kind: 'acp:qwen', label: 'Qwen Code', vendor: 'Alibaba', tier: 'basic', state: 'missing', version: null } as any;
  const v = await render(h(InstallLines, { item, onSetLocation: () => undefined }));
  const height = () => parseInt((v.host.querySelector('.install-term') as HTMLElement).style.height);
  const empty = height();
  const fake = fakeTerminal(0);
  await act(async () => terminalHooks.at(-1)(fake.term));
  fake.active.getLine = (i: number) => ({ translateToString: (): string => (i < 8 ? 'x' : '') });
  fake.active.cursorY = 8;
  await act(async () => fake.written.forEach((f) => f()));
  assert.ok(height() > empty, 'it grew with the output');
  await act(async () => terminalHooks.at(-1)(null));
  assert.equal(fake.written.length, 0, 'the watch ended');
  await v.unmount();
});

test('leaving the page while its terminal is shown stops watching it', async () => {
  await act(async () => useHarnessRuns.setState({ runs: [run] as any, tools: { npm: true, brew: true, npmWritable: true }, settled: {} }));
  const item = { kind: 'acp:qwen', label: 'Qwen Code', vendor: 'Alibaba', tier: 'basic', state: 'missing', version: null } as any;
  const v = await render(h(InstallLines, { item, onSetLocation: () => undefined }));
  const fake = fakeTerminal(2);
  await act(async () => terminalHooks.at(-1)(fake.term));
  assert.equal(fake.written.length, 1, 'watching');
  await v.unmount();
  assert.equal(fake.written.length, 0, 'the watch ended with the page');
});
