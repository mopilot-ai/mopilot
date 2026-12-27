// The hover card on GitHub pull request and issue links: nothing is asked until the pointer rests, the card shows only what was readable, results are kept, and the terminal's link provider offers the same card and opens a link on a modified click.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeTerminal, terminalInstances } from './support/terminal-ui-fake';
import './support/dom.ts';
import { createElement } from 'react';
import { fakeStore, markdownStub, settle, render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore, popoverStubs } from './support/stubs.ts';

const store = fakeStore({ prefs: { codeFontSize: 12, keybindings: {} } });
class FakeFit {
  fit() {}
}
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};
const peeks: string[] = [];
let answer: (url: string) => unknown = () => ({ ok: false, reason: 'not_found', error: 'no' });
const opened: string[] = [];
mock.module('@xterm/xterm', { namedExports: { Terminal: FakeTerminal } });
mock.module('@xterm/addon-fit', { namedExports: { FitAddon: FakeFit } });
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
const stubs = popoverStubs({ item: 'button' });
// a card with a close button, which is how the real Popover reports an Escape or an outside press
mock.module('../src/components/ui/Popover.tsx', {
  namedExports: {
    ...stubs,
    Popover: ({ open, children, onClose }: any) =>
      open
        ? createElement('div', { className: 'peek-card' }, children, createElement('button', { 'data-close': true, onClick: onClose }, 'x'))
        : null,
  },
});
stubStore(store.exports);
installNativeStub({
  pty: { onEvent: () => () => undefined, spawn: async () => undefined, write() {}, resize() {}, kill: async () => undefined },
  codePages: {
    peek: async (url: string) => {
      peeks.push(url);
      return answer(url);
    },
  },
  shell: { openExternal: async (u: string) => void opened.push(u) },
});
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: markdownStub({ dark: true }) });
const { act } = await import('react');
const { PeekHover, PeekFacts, REST_MS } = await import('../src/components/markdown/LinkPeek.tsx');
const { TerminalPanel } = await import('../src/components/panels/TerminalPanel.tsx');
const { readPeek, resetPeekCache, checksWords, stateWords } = await import('../src/lib/linkPeek.ts');

const PR = 'https://github.com/acme/demo/pull/7';
const peek = (more: Record<string, unknown> = {}) => ({
  kind: 'pull',
  repo: 'acme/demo',
  number: 7,
  title: 'Fix the parser',
  state: 'open',
  reason: null,
  author: 'amy',
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'plain', color: null },
  ],
  checks: { total: 3, passed: 1, failed: 1, running: 1 },
  ...more,
});
const rest = () => act(() => new Promise<void>((r) => setTimeout(r, REST_MS + 60)));
const event = (type: string, init: Record<string, unknown> = {}) =>
  new (globalThis as any).window.MouseEvent(type, { bubbles: true, ...init });

beforeEach(() => {
  peeks.length = 0;
  opened.length = 0;
  resetPeekCache();
  answer = () => ({ ok: true, peek: peek() });
});

test('words: check totals and a state with its reason', () => {
  assert.equal(checksWords({ total: 0, passed: 0, failed: 0, running: 0 }), 'No checks');
  assert.equal(checksWords({ total: 3, passed: 1, failed: 2, running: 1 }), '2 failing');
  assert.equal(checksWords({ total: 3, passed: 1, failed: 0, running: 2 }), '2 running');
  assert.equal(checksWords({ total: 2, passed: 2, failed: 0, running: 0 }), 'All checks passed');
  assert.equal(stateWords(peek() as any), 'Open');
  assert.equal(stateWords(peek({ state: 'closed', reason: 'not planned' }) as any), 'Closed · not planned');
  assert.equal(stateWords(peek({ state: 'closed', reason: 'completed' }) as any), 'Closed');
});

test('a read is kept for a few minutes, never rejects, and one that said nothing is asked again', async () => {
  assert.deepEqual((await readPeek(PR, 0))?.title, 'Fix the parser');
  await readPeek(PR, 60_000);
  assert.equal(peeks.length, 1);
  await readPeek(PR, 4 * 60_000);
  assert.equal(peeks.length, 2, 'older than the keep time');
  const other = `${PR}0`;
  answer = () => ({ ok: false, reason: 'signed_out', error: 'x' });
  assert.equal(await readPeek(other), null);
  await readPeek(other);
  assert.equal(peeks.filter((u) => u === other).length, 2);
  answer = () => {
    throw new Error('bridge gone');
  };
  assert.equal(await readPeek(`${PR}1`), null);
});

test('the card: state, reference, title, author, check words and labels', async () => {
  const v = await render(createElement(PeekFacts, { peek: peek() as any }));
  const text = v.host.textContent!;
  for (const part of ['Open', 'acme/demo#7', 'Fix the parser', '@amy', '1 failing', 'bug', 'plain']) assert.ok(text.includes(part), part);
  assert.equal(v.host.querySelector('[data-checks]')?.getAttribute('data-checks'), 'failed');
  await v.unmount();
  const issue = await render(
    createElement(PeekFacts, { peek: peek({ kind: 'issue', checks: null, author: null, labels: [], state: 'closed' }) as any }),
  );
  assert.equal(issue.host.querySelector('[data-checks]'), null);
  assert.equal(issue.host.querySelector('.peek-card-labels'), null);
  await issue.unmount();
  for (const state of ['merged', 'closed', 'draft', 'open']) {
    const w = await render(createElement(PeekFacts, { peek: peek({ state }) as any }));
    assert.ok(w.host.querySelector('svg'), state);
    await w.unmount();
  }
  for (const [checks, want] of [
    [{ total: 2, passed: 0, failed: 0, running: 2 }, 'running'],
    [{ total: 2, passed: 2, failed: 0, running: 0 }, 'passed'],
  ] as const) {
    const w = await render(createElement(PeekFacts, { peek: peek({ checks }) as any }));
    assert.equal(w.host.querySelector('[data-checks]')?.getAttribute('data-checks'), want);
    await w.unmount();
  }
});

test('nothing is asked until the pointer rests; leaving first asks nothing', async () => {
  const v = await render(createElement(PeekHover as any, { href: PR }, createElement('a', { href: PR }, 'link')));
  const anchor = v.host.querySelector('.peek-anchor')!;
  await act(async () => void anchor.dispatchEvent(event('mouseover')));
  await act(async () => void anchor.dispatchEvent(new (globalThis as any).window.MouseEvent('mouseout', { bubbles: true })));
  await rest();
  assert.equal(peeks.length, 0);
  await v.unmount();
});

test('a resting pointer asks once and shows the card; leaving, a press and focus work as expected', async () => {
  const v = await render(createElement(PeekHover as any, { href: PR }, createElement('a', { href: PR }, 'link')));
  const span = v.host.querySelector('.peek-anchor') as HTMLElement;
  const react = (type: string, init: Record<string, unknown> = {}) => act(async () => void span.dispatchEvent(event(type, init)));
  await react('mouseover');
  await rest();
  assert.deepEqual(peeks, [PR]);
  assert.ok(v.host.ownerDocument.body.textContent!.includes('Fix the parser'));
  await react('mouseout');
  await rest();
  assert.equal(v.host.ownerDocument.body.textContent!.includes('Fix the parser'), false, 'closes after the pointer leaves');
  await react('mouseover');
  await rest();
  assert.equal(peeks.length, 1, 'the second look is answered from the kept read');
  await react('mousedown');
  assert.equal(v.host.ownerDocument.body.textContent!.includes('Fix the parser'), false, 'a press opens the link instead');
  const link = span.querySelector('a') as any;
  const focus = async (visible: boolean) => {
    link.matches = (s: string) => s === ':focus-visible' && visible;
    await act(async () => void link.dispatchEvent(new (globalThis as any).window.FocusEvent('focusin', { bubbles: true })));
    await rest();
  };
  await focus(false);
  assert.equal(v.host.ownerDocument.body.textContent!.includes('Fix the parser'), false, 'focus from a click opens nothing');
  await focus(true);
  assert.ok(v.host.ownerDocument.body.textContent!.includes('Fix the parser'));
  await act(async () => void (v.host.ownerDocument.body.querySelector('[data-close]') as HTMLElement).click());
  assert.equal(v.host.ownerDocument.body.textContent!.includes('Fix the parser'), false, 'Escape or a press outside closes it');
  await act(async () => void span.dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true })));
  await v.unmount();
});

test('a link the account cannot read shows nothing, and other links are left alone', async () => {
  answer = () => ({ ok: false, reason: 'not_found', error: 'no' });
  const v = await render(createElement(PeekHover as any, { href: PR }, createElement('a', { href: PR }, 'link')));
  const span = v.host.querySelector('.peek-anchor')!;
  await act(async () => void span.dispatchEvent(event('mouseover')));
  await rest();
  assert.equal(peeks.length, 1);
  assert.equal(v.host.ownerDocument.body.querySelector('.peek-card'), null);
  assert.equal(v.host.ownerDocument.body.textContent!.includes('Fix the parser'), false);
  await v.unmount();
  const plain = await render(createElement(PeekHover as any, { href: 'https://example.com/x' }, createElement('a', null, 'x')));
  assert.equal(plain.host.querySelector('.peek-anchor'), null);
  const none = await render(createElement(PeekHover as any, { href: undefined }, createElement('a', null, 'y')));
  assert.equal(none.host.querySelector('.peek-anchor'), null);
  await plain.unmount();
  await none.unmount();
});

test('the terminal offers GitHub links with a card on rest, and opens one on a modified click only', async () => {
  const r = await render(createElement(TerminalPanel, { cwd: '/repo' }));
  await settle(act);
  const term = terminalInstances.at(-1)!;
  term.lines = [`merged ${PR}.`, 'nothing here'];
  const provider = term.linkProviders[0];
  let links: any[] | undefined;
  provider.provideLinks(1, (l) => (links = l));
  assert.equal(links!.length, 1);
  assert.deepEqual(links![0].range, { start: { x: 8, y: 1 }, end: { x: 8 + PR.length - 1, y: 1 } });
  provider.provideLinks(2, (l) => (links = l));
  assert.equal(links, undefined);
  provider.provideLinks(9, (l) => (links = l));
  assert.equal(links, undefined);
  provider.provideLinks(1, (l) => (links = l));
  const link = links![0];
  link.activate({ metaKey: false, ctrlKey: false }, link.text);
  assert.deepEqual(opened, []);
  link.activate({ metaKey: true, ctrlKey: false }, link.text);
  link.activate({ metaKey: false, ctrlKey: true }, link.text);
  await act(async () => {});
  assert.deepEqual(opened, [PR, PR]);
  // leaving before the rest asks nothing; resting asks and shows the card at the pointer; leaving closes it
  link.hover({ clientX: 10, clientY: 20 }, link.text);
  await act(async () => link.leave());
  await rest();
  assert.equal(peeks.length, 0);
  await act(async () => link.hover({ clientX: 10, clientY: 20 }, link.text));
  await rest();
  assert.deepEqual(peeks, [PR]);
  assert.ok(r.host.ownerDocument.body.textContent!.includes('Fix the parser'));
  await act(async () => void (r.host.ownerDocument.body.querySelector('[data-close]') as HTMLElement).click());
  assert.equal(r.host.ownerDocument.body.textContent!.includes('Fix the parser'), false);
  await act(async () => link.hover({ clientX: 1, clientY: 2 }, link.text));
  await rest();
  await act(async () => link.leave());
  assert.equal(r.host.ownerDocument.body.textContent!.includes('Fix the parser'), false);
  await r.unmount();
});

test('a link that wraps over terminal rows is one link, found from any of its rows', async () => {
  const r = await render(createElement(TerminalPanel, { cwd: '/repo' }));
  await settle(act);
  const term = terminalInstances.at(-1)!;
  const provider = term.linkProviders[0];
  let rows: string[] = [];
  let wraps = new Set<number>();
  term.buffer.active.getLine = (i: number) =>
    i < rows.length ? ({ isWrapped: wraps.has(i), translateToString: () => rows[i] } as any) : undefined;
  const at = (y: number) => {
    let links: any[] | undefined;
    provider.provideLinks(y, (l) => (links = l));
    return links?.map((l) => ({ text: l.text, range: l.range }));
  };
  // 10 columns: the address runs over five rows and "12" is split
  const text = `see ${PR}2 now`;
  rows = text.match(/.{1,10}/g)!;
  wraps = new Set(rows.map((_, i) => i).slice(1));
  const end = 4 + PR.length + 1 - 1;
  const want = [{ text: `${PR}2`, range: { start: { x: 5, y: 1 }, end: { x: (end % 10) + 1, y: Math.floor(end / 10) + 1 } } }];
  for (let y = 1; y <= want[0].range.end.y; y++) assert.deepEqual(at(y), want, `row ${y}`);
  // a link on a later row of the same line is not offered for an earlier one
  rows = ['x'.repeat(10), PR];
  wraps = new Set([1]);
  assert.equal(at(1), undefined);
  // a very long line is followed only so far each way
  rows = [PR, ...Array.from({ length: 80 }, () => 'y'), ` ${PR}`];
  wraps = new Set(rows.map((_, i) => i).slice(1));
  assert.equal(at(41), undefined);
  assert.deepEqual(
    at(82)?.map((l) => l.range.start),
    [{ x: 2, y: 82 }],
  );
  await r.unmount();
});
