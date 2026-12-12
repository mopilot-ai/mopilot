// The rebuilt chat model sheet shows a pick at once, waits its turn for a second one and takes a refused one back (#4986 F3; ui/composer/ChatModelSheetsV2.tsx).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { deferred } from './support/async-scenarios';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const shimPath = '../mobile/src/components/ChatModelSheet';
const hookPath = '../mobile/src/remote/useChatControls';
const clientPath = '../mobile/src/remote/client';
const phone = mockPhoneUi();
const { ChatModelPill, ChatModelSheets } = await import(shimPath);
const { useChatControls } = await import(hookPath);
const { ownedRequest } = await import(clientPath);

phone.set('v2');
after(() => phone.set('classic'));

const ALL = ['options.get', 'options.set', 'chat.switch', 'chats.pin'];
const MODELS = [
  {
    id: 'm1',
    label: 'M1',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High' },
    ],
    defaultEffort: 'low',
  },
  { id: 'm2', label: 'M2', efforts: [{ id: 'medium', label: 'Medium' }], defaultEffort: 'medium' },
  { id: 'm3', label: 'M3', description: 'The newest', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low' },
  { id: 'm0', label: 'Old M', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low', more: true },
];
const ROWS = [
  { id: 'default', label: 'Ask', detail: 'Ask first' },
  { id: 'auto-review', label: 'Auto', detail: 'Reviewed' },
  { id: 'full-access', label: 'Full access', detail: 'No prompts' },
];

/** A Mac with one chat whose settings the phone reads and changes; `over` replaces a method's answer. */
function mac(o: { methods?: string[]; state?: Record<string, any>; over?: (method: string, params: any) => unknown } = {}) {
  const st: Record<string, any> = { model: 'm1', effort: 'low', permission: 'default', harnessId: 'claude', switching: false, ...o.state };
  const label = (id: string) => (id === 'claude' ? 'Claude Code' : 'Codex');
  const { runtime, calls, state } = scripted((method, p) => {
    const given = o.over?.(method, p);
    if (given !== undefined) return given;
    if (method === 'machine.hello') return { capabilities: { methods: o.methods ?? ALL, permissionCeiling: 'auto-review' } };
    if (method === 'options.get')
      return {
        models: MODELS,
        model: st.model,
        effort: st.effort,
        harness: label(st.harnessId),
        harnessId: st.harnessId,
        switching: st.switching,
        permission: { value: st.permission, rows: ROWS },
      };
    if (method === 'harnesses.list')
      return {
        harnesses: [
          { id: 'claude', label: 'Claude Code' },
          { id: 'codex', label: 'Codex' },
          { id: 'acp:x', label: 'Gemini' },
        ],
      };
    if (method === 'options.set') {
      if (p.value !== undefined) st.permission = p.value;
      else Object.assign(st, { model: p.model, effort: p.effort });
      return { chosen: true };
    }
    if (method === 'chat.switch') {
      st.switching = p.harness !== 'claude';
      st.harnessId = p.harness;
      return { switched: true };
    }
    return undefined;
  });
  return { runtime, calls, st, state };
}

const mounted: any[] = [];
/** The pill and its sheet as the chat draws them, with the controls read by the hook; `extra` adds the screen's optional reads. */
async function mount(runtime: any, o: { ownHarness?: string; extra?: Record<string, unknown> } = {}) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const failures: string[] = [];
  const closes: unknown[] = [];
  const request = ownedRequest(runtime);
  const Probe = () => {
    const s = useChatControls(request, 'c');
    const [sheet, setSheet] = useState<any>(null);
    return createElement(
      'div',
      null,
      createElement(ChatModelPill, { controls: s.controls, pendingAgent: s.pendingAgent, open: () => setSheet('model') }),
      createElement(ChatModelSheets, {
        request,
        chatId: 'c',
        controls: s.controls,
        reload: s.reload,
        ownHarness: 'ownHarness' in o ? o.ownHarness : 'claude',
        failed: (m: string) => failures.push(m),
        sheet,
        setSheet: (next: any) => (closes.push(next), setSheet(next)),
        ...o.extra,
      }),
    );
  };
  await act(async () => root.render(createElement(Probe)));
  await flush();
  return { host, failures, closes };
}
const sets = (m: ReturnType<typeof mac>) => m.calls.filter(([c]) => c === 'options.set');

test('a pick shows in the pill at once and a second one waits its turn, so the sheet and the Mac end on the last tap (#4986)', async () => {
  const saving = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.set' ? saving.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  await click('M2');
  assert.ok(v.host.querySelector('button[aria-label="Model, M2 Medium"]'), 'shown before the Mac answers');
  await click('Model, M2 Medium');
  await click('M3');
  assert.equal(sets(m).length, 1);
  await act(async () => saving.resolve({ chosen: true }));
  await flush();
  assert.equal(sets(m).length, 2);
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', model: 'm3', effort: 'low' }]);
});

test('an agent pick shows at once: the pill names the agent while the move is held, and a refusal takes it back (#4986)', async () => {
  const held = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'chat.switch' ? held.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  await click('Codex');
  assert.ok(v.host.querySelector('button[aria-label="Model, Codex Confirming switch…"]'));
  await act(async () => held.reject(new Error('Codex is not signed in.')));
  await flush();
  assert.deepEqual(v.failures, ['Codex is not signed in.']);
  assert.ok(v.host.querySelector('button[aria-label="Model, M1 Low"]'));
});

test('a menu row picked before the read-back of an agent move is not sent to the new agent: the read is asked for again (#4986)', async () => {
  let reads = 0;
  const readBack = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.get' && ++reads > 1 ? readBack.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  await click('Codex');
  await flush();
  await click('Model, Codex Next message');
  const before = reads;
  await click('M2');
  assert.equal(sets(m).length, 0);
  assert.equal(reads, before + 1, 'the read is asked for again');
  await act(async () => readBack.resolve({ harnessId: 'codex', harness: 'Codex', switching: true, models: MODELS, model: 'm1' }));
  assert.ok(v.host);
});

test('an agent only the Mac’s states name shows by the name the app gives its id, until the read-back (#4986)', async () => {
  const row = (id: string, label: string) => ({
    id,
    label,
    kind: 'acp',
    state: 'ready',
    reason: null,
    canSwitch: true,
    switchReason: null,
  });
  for (const [id, shown] of [
    ['acp:y', 'Model, Y'],
    ['acp:', 'Model, acp:'],
  ]) {
    const held = deferred<unknown>();
    const m = mac({ over: (method) => (method === 'chat.switch' ? held.promise : undefined) });
    const v = await mount(m.runtime, { extra: { harnessStates: [row(id, 'Odd agent')] } });
    await click('Model, M1 Low');
    await click('Odd agent');
    assert.ok(v.host.querySelector(`button[aria-label="${shown} Confirming switch…"]`), id);
    await act(async () => held.resolve({ switched: true }));
    await flush();
  }
});
