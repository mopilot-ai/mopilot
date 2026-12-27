// Settings > Labs: the rows main lists, a switch that reaches main, the sub-features shown only while Bots are on, the line said before Bots turn off while a bot works, and a locked switch.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import { stubBotLeaves } from './support/botLeaves.ts';

const toasts: any[] = [];
let working = 0;
/** bots whose worker stopped in the middle of its turn to ask for an approval */
let waiting = 0;
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => false } });
mock.module('../src/store/core.ts', { namedExports: { toast: (...a: any[]) => toasts.push(a), toastFailure: () => () => undefined } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: {
    useMollyState: () => ({
      state: {
        ok: true,
        bots: [
          ...Array.from({ length: working }, () => ({ counts: { needs_you: 0, working: 1 }, paused: false, runs: [], chats: [] })),
          ...Array.from({ length: waiting }, () => ({
            counts: { needs_you: 0, working: 0 },
            paused: false,
            runs: [],
            chats: [{ chatId: 'w', role: 'worker', needs: 'approval' }],
          })),
        ],
      },
      loading: false,
    }),
  },
});

const row = (key: string, patch: any = {}) => ({
  key,
  name: key === 'molly' ? 'Bots' : `Row ${key}`,
  line: 'a line',
  needs: key === 'molly' ? null : 'molly',
  restart: false,
  on: false,
  choice: null,
  locked: null,
  ...patch,
});

test('only Bots shows, and a switch is sent to main', async (t) => {
  const calls: any[] = [];
  let rows = [row('molly'), row('molly.asks')]; // a row main sent for a key Labs does not list is not shown
  useFakeNative(t, {
    labs: {
      list: async () => rows,
      set: async (key: string, on: boolean) => {
        calls.push([key, on]);
        rows = rows.map((r) => (r.key === key ? { ...r, on, choice: on } : r));
        return rows;
      },
    },
  });
  const { LabsSettings, offWarning } = await import('../src/components/pages/settings/Labs.tsx');
  assert.equal(offWarning(0), null);
  assert.match(offWarning(1)!, /^A bot is working/);
  assert.match(offWarning(3)!, /^3 bots are working/);
  const view = await render(h(LabsSettings));
  await flush();
  assert.match(view.host.textContent!, /can change, or have rough edges/);
  const switches = () => [...view.host.querySelectorAll('[role=switch]')];
  assert.equal(switches().length, 1);
  await click(switches()[0]);
  assert.deepEqual(calls, [['molly', true]]);
  assert.equal(switches().length, 1);
  assert.equal(view.host.textContent!.includes('Restart to apply'), false);
  await view.unmount();
});

test('turning Bots off while a bot works says what happens first; Keep on changes nothing', async (t) => {
  working = 2;
  const calls: any[] = [];
  let rows = [row('molly', { on: true, choice: true })];
  useFakeNative(t, {
    labs: {
      list: async () => rows,
      set: async (key: string, on: boolean) => {
        calls.push([key, on]);
        rows = [row('molly', { on, choice: on })];
        return rows;
      },
    },
  });
  const { LabsSettings } = await import('../src/components/pages/settings/Labs.tsx');
  const view = await render(h(LabsSettings));
  await flush();
  await click(view.host.querySelector('[role=switch]'));
  assert.deepEqual(calls, []);
  assert.match(view.host.textContent!, /2 bots are working\. Waits stop; running chats stay as chats\./);
  const button = (name: string) => [...view.host.querySelectorAll('button')].find((b) => b.textContent === name);
  await click(button('Keep on'));
  assert.deepEqual(calls, []);
  assert.equal(view.host.textContent!.includes('bots are working'), false);
  await click(view.host.querySelector('[role=switch]'));
  await click(button('Turn off'));
  assert.deepEqual(calls, [['molly', false]]);
  working = 0;
  await view.unmount();
});

test('a bot whose worker waits for an approval is in the middle of something too', async (t) => {
  waiting = 1;
  const calls: any[] = [];
  const rows = [row('molly', { on: true, choice: true })];
  useFakeNative(t, { labs: { list: async () => rows, set: async (...a: any[]) => (calls.push(a), rows) } });
  const { LabsSettings } = await import('../src/components/pages/settings/Labs.tsx');
  const view = await render(h(LabsSettings));
  await flush();
  await click(view.host.querySelector('[role=switch]'));
  assert.deepEqual(calls, []);
  assert.match(view.host.textContent!, /A bot is working\. Waits stop/);
  waiting = 0;
  await view.unmount();
});

test('with no bot working Bots turn off at once; a locked or restart row says so', async (t) => {
  working = 0;
  const calls: any[] = [];
  let rows = [row('molly', { on: true, choice: true, restart: true, locked: 'server' })];
  useFakeNative(t, {
    labs: {
      list: async () => rows,
      set: async (key: string, on: boolean) => {
        calls.push([key, on]);
        rows = [row('molly', { on: true, choice: on, restart: true })];
        return rows;
      },
    },
  });
  const { LabsSettings } = await import('../src/components/pages/settings/Labs.tsx');
  const view = await render(h(LabsSettings));
  await flush();
  assert.match(view.host.textContent!, /Turned off by MoPilot/);
  assert.equal([...view.host.querySelectorAll('[role=switch]')].filter((s) => (s as HTMLButtonElement).disabled).length, 1);
  assert.equal(calls.length, 0, 'a locked switch takes no click');
  await view.unmount();
  rows = [row('molly', { on: true, choice: true, restart: true })];
  const again = await render(h(LabsSettings));
  await flush();
  await click(again.host.querySelector('[role=switch]'));
  assert.deepEqual(calls, [['molly', false]]);
  assert.match(again.host.textContent!, /Restart to apply/);
  await again.unmount();
});

test('the list is read again on any flag change, a server kill showing as locked at once', async (t) => {
  let rows = [row('molly')];
  let notify: () => void = () => undefined;
  let reads = 0;
  useFakeNative(t, {
    flags: { onChanged: (cb: () => void) => ((notify = cb), () => undefined), isEnabled: () => false },
    labs: {
      list: async () => (reads++, rows),
      set: async () => rows,
    },
  });
  const { LabsSettings } = await import('../src/components/pages/settings/Labs.tsx');
  const view = await render(h(LabsSettings));
  await flush();
  assert.equal(reads, 1);
  rows = [row('molly', { locked: 'server' })];
  notify();
  await flush();
  assert.equal(reads, 2);
  assert.match(view.host.textContent!, /Turned off by MoPilot/);
  await view.unmount();
});
