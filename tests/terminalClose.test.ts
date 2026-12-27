// src/lib/terminalClose.ts: a terminal with a command running in it closes only once the person agrees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';
import {
  closeTerminals,
  hideTerminalPanel,
  isLiveTerminal,
  noteEnded,
  RUNNING_QUESTION,
  tellPanelShells,
  terminalPtys,
} from '../src/lib/terminalClose.ts';

function fake(running: Record<string, boolean>, agree = true) {
  const asked: string[] = [];
  const read: string[] = [];
  installNativeStub({
    pty: {
      running: async (id: string) => {
        read.push(id);
        if (!(id in running)) throw new Error('gone');
        return running[id];
      },
    },
  });
  (globalThis as any).window = { confirm: (text: string) => (asked.push(text), agree) };
  let closed = 0;
  return { asked, read, close: () => void closed++, closed: () => closed };
}

test('no terminal among what closes: it closes at once, nothing read or asked', () => {
  const f = fake({});
  void closeTerminals([], f.close);
  assert.equal(f.closed(), 1);
  assert.deepEqual([f.read, f.asked], [[], []]);
});

test('a terminal is live while one of its panes has not ended with its lines left on screen; another tab is no terminal', () => {
  const tab = { kind: 'terminal', id: 't' };
  assert.equal(isLiveTerminal(tab), true);
  noteEnded('t');
  assert.equal(isLiveTerminal(tab), false);
  assert.equal(isLiveTerminal({ ...tab, termLayout: { dir: 'row', a: { pane: 't' }, b: { pane: 'shell' }, ratio: 0.5 } }), true);
  assert.equal(isLiveTerminal({ kind: 'browser', id: 'b' }), false);
});

test('idle shells, and ones that cannot be read, close without a question', async () => {
  const f = fake({ a: false });
  await closeTerminals(['a', 'gone'], f.close);
  assert.equal(f.closed(), 1);
  assert.deepEqual(f.asked, []);
});

test('a running command is asked about once, and stays unless the person agrees', async () => {
  const no = fake({ a: false, b: true, c: true }, false);
  await closeTerminals(['a', 'b', 'c'], no.close);
  assert.equal(no.closed(), 0);
  assert.deepEqual(no.asked, [RUNNING_QUESTION]);
  const yes = fake({ b: true });
  await closeTerminals(['b'], yes.close);
  assert.equal(yes.closed(), 1);
});

test('the shells of the closing tabs: each terminal tab’s panes, no other kind of tab', () => {
  assert.deepEqual(
    terminalPtys([
      { kind: 'browser', id: 'web' },
      { kind: 'terminal', id: 't1' },
      { kind: 'terminal', id: 't2', termLayout: { dir: 'row', ratio: 0.5, a: { pane: 't2' }, b: { pane: 't3' } } as any },
    ]),
    ['t1', 't2', 't3'],
  );
});

test('hiding the bottom panel asks when one of its shells runs a command, and only then', async () => {
  const hidden: number[] = [];
  const hide = () => hidden.push(1);
  await hideTerminalPanel(hide);
  assert.equal(hidden.length, 1, 'no panel: nothing to ask about');
  installNativeStub({ pty: { running: async (id: string) => id === 'busy' } });
  const gone = tellPanelShells(() => ['idle', 'busy']);
  window.confirm = () => false;
  await hideTerminalPanel(hide);
  assert.equal(hidden.length, 1, 'the panel stays');
  window.confirm = () => true;
  await hideTerminalPanel(hide);
  assert.equal(hidden.length, 2);
  gone();
  window.confirm = () => assert.fail('a panel that went has no shells');
  await hideTerminalPanel(hide);
  assert.equal(hidden.length, 3);
});
