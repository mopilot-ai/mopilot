// A move to another agent is one round trip: the Mac's answer carries the chat's controls, a tap while another pick saves waits its turn, a read that began mid-move cannot undo it, and a model picked right after applies to the new agent (#6332 P4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { deferred } from './support/async-scenarios';

const shimPath = '../mobile/src/components/ChatModelSheet';
const hookPath = '../mobile/src/remote/useChatControls';
const clientPath = '../mobile/src/remote/client';
const pillsPath = '../mobile/src/components/ChatPills';
const { ChatModelSheets } = await import(shimPath);
const { ChatPills } = await import(pillsPath);
const { useChatControls } = await import(hookPath);
const { ownedRequest } = await import(clientPath);

const CLAUDE_MODELS = [
  { id: 'c1', label: 'Opus', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low' },
  { id: 'c2', label: 'Sonnet', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low' },
];
const CODEX_MODELS = [
  { id: 'x1', label: 'Sol', efforts: [{ id: 'high', label: 'High' }], defaultEffort: 'high' },
  { id: 'x2', label: 'Mini', efforts: [{ id: 'high', label: 'High' }], defaultEffort: 'high' },
];
const ROWS = [{ id: 'default', label: 'Ask', detail: 'Ask first' }];
const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', 'acp:x': 'Gemini' };
const MODELS: Record<string, unknown[]> = { claude: CLAUDE_MODELS, codex: CODEX_MODELS, 'acp:x': [] };

/** A Mac whose one chat moves on `chat.switch`; `carry` says whether its answer carries the controls (an older Mac's does not). */
function mac(o: { carry?: boolean; over?: (method: string, p: any) => unknown } = {}) {
  const st = { harnessId: 'claude', switching: false, model: 'c1' };
  const read = () => ({
    models: MODELS[st.harnessId],
    model: st.model,
    effort: st.harnessId === 'claude' ? 'low' : 'high',
    harness: NAMES[st.harnessId],
    harnessId: st.harnessId,
    switching: st.switching,
    permission: { value: 'default', rows: ROWS },
  });
  const { runtime, calls } = scripted((method, p) => {
    const given = o.over?.(method, p);
    if (given !== undefined) return given;
    if (method === 'machine.hello')
      return { capabilities: { methods: ['options.get', 'options.set', 'chat.switch'], permissionCeiling: 'auto-review' } };
    if (method === 'options.get') return read();
    if (method === 'harnesses.list')
      return {
        harnesses: Object.entries(NAMES).map(([id, label]) => ({ id, label })),
      };
    if (method === 'options.set') {
      st.model = p.model;
      return { chosen: true };
    }
    if (method === 'chat.switch') {
      st.harnessId = p.harness;
      st.switching = p.harness !== 'claude';
      st.model = (MODELS[p.harness][0] as { id: string } | undefined)?.id ?? '';
      return { switched: true, ...(o.carry !== false && { controls: read() }) };
    }
    return undefined;
  });
  return { runtime, calls, st };
}
const count = (m: ReturnType<typeof mac>, method: string) => m.calls.filter(([c]) => c === method).length;

const mounted: any[] = [];
let probe: any = null;
async function mount(runtime: any) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const failures: string[] = [];
  const request = ownedRequest(runtime);
  const Probe = () => {
    const s = useChatControls(request, 'c');
    probe = s;
    const [sheet, setSheet] = useState<any>(null);
    return createElement(
      'div',
      null,
      createElement(ChatPills, {
        controls: s.controls,
        pendingAgent: s.pendingAgent,
        openModel: () => setSheet('model'),
        openPermission: () => {},
      }),
      createElement(ChatModelSheets, {
        request,
        chatId: 'c',
        controls: s.controls,
        reload: s.reload,
        ownHarness: 'claude',
        failed: (m: string) => failures.push(m),
        sheet,
        setSheet,
      }),
    );
  };
  await act(async () => root.render(createElement(Probe)));
  await flush();
  return { host, failures };
}
const pill = (v: { host: HTMLElement }) => v.host.querySelector('button[aria-label^="Model, "]')?.getAttribute('aria-label');

test('a move answered with the controls is one request: no read-back, and the pill shows the new agent at once', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  const reads = count(m, 'options.get');
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  assert.equal(count(m, 'chat.switch'), 1);
  assert.equal(count(m, 'options.get'), reads, 'nothing read back');
  assert.equal(pill(v), 'Model, Codex Next message');
  assert.equal(probe.controls.options.models[0].label, 'Sol', 'the new agent’s own menus');
  assert.equal(probe.controls.moved, undefined);
});

test('an older Mac that sends no controls is read back as before', async () => {
  const m = mac({ carry: false });
  const v = await mount(m.runtime);
  const reads = count(m, 'options.get');
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  assert.ok(count(m, 'options.get') > reads, 'read back');
  assert.equal(pill(v), 'Model, Codex Next message');
});

test('a model picked right after a move is sent for the new agent, not turned into a bare reload', async () => {
  const m = mac();
  await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  await click('Model, Codex Next message');
  const reads = count(m, 'options.get');
  await click('Mini');
  await flush();
  assert.deepEqual(m.calls.filter(([c]) => c === 'options.set').at(-1), ['options.set', { chatId: 'c', model: 'x2', effort: 'high' }]);
  assert.ok(count(m, 'options.get') >= reads);
});

test('two moves tapped while the first is out are both sent, in order, and the chat ends on the last', async () => {
  const first = deferred<unknown>();
  let n = 0;
  const m = mac({ over: (method) => (method === 'chat.switch' && n++ === 0 ? first.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await click('Model, Codex Confirming switch…');
  await click('Agent');
  await click('Gemini');
  assert.equal(count(m, 'chat.switch'), 1, 'the second waits for the first');
  await act(async () => {
    m.st.harnessId = 'codex';
    first.resolve({ switched: true });
  });
  await flush();
  assert.deepEqual(
    m.calls.filter(([c]) => c === 'chat.switch').map(([, p]: any) => p.harness),
    ['codex', 'acp:x'],
  );
  assert.equal(v.failures.length, 0);
  assert.equal(probe.controls.harness.id, 'acp:x');
});

test('a read that began before the move and lands after its answer cannot undo it', async () => {
  const slow = deferred<unknown>();
  let reads = 0;
  const m = mac({ over: (method) => (method === 'options.get' && ++reads === 2 ? slow.promise : undefined) });
  const v = await mount(m.runtime);
  act(() => probe.reload());
  await flush();
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  assert.equal(pill(v), 'Model, Codex Next message');
  await act(async () =>
    slow.resolve({ models: CLAUDE_MODELS, model: 'c1', harness: 'Claude Code', harnessId: 'claude', switching: false }),
  );
  await flush();
  assert.equal(pill(v), 'Model, Codex Next message', 'the old read is dropped');
});

test('a refused move is taken back in the Mac’s words and the controls stay as they were', async () => {
  const m = mac({
    over: (method) => {
      if (method === 'chat.switch') throw new Error('Codex is not signed in.');
    },
  });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  assert.deepEqual(v.failures, ['Codex is not signed in.']);
  assert.equal(pill(v), 'Model, Opus Low');
});

test('the first message after a held move says the chat is moving, until the Mac no longer holds it', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  assert.equal(pill(v), 'Model, Codex Next message');
  await act(async () => probe.markMoving());
  assert.equal(pill(v), 'Model, Codex Moving…');
  // the Mac moved the chat: the next read says it is no longer held
  m.st.switching = false;
  await act(async () => probe.reload());
  await flush();
  assert.equal(pill(v), 'Model, Sol High');
  assert.equal(probe.controls.sending, undefined);
});

test('a send that ends takes the moving words back while the move is still held; ending again changes nothing', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  await act(async () => probe.markMoving());
  assert.equal(pill(v), 'Model, Codex Moving…');
  await act(async () => probe.clearMoving());
  assert.equal(pill(v), 'Model, Codex Next message', 'refused or waiting: the move waits for a next message again');
  await act(async () => probe.clearMoving());
  assert.equal(pill(v), 'Model, Codex Next message');
});

test("a move's answer that holds nothing any more ends the moving words", async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  await act(async () => probe.markMoving());
  // back to the chat's own agent: the Mac's answer says nothing is held
  await click('Model, Codex Moving…');
  await click('Agent');
  await click('Claude Code');
  await flush();
  assert.equal(probe.controls.switching, false);
  assert.equal(probe.controls.sending, undefined);
  assert.equal(pill(v), 'Model, Opus Low');
});

test('a chat left while its message carried the move does not come back still saying it is moving', async () => {
  const m = mac();
  await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await flush();
  await act(async () => probe.markMoving());
  // the screen goes away mid-send; the message then fails, so the Mac still holds the move
  const again = await mount(m.runtime);
  assert.equal(pill(again), 'Model, Codex Next message');
  assert.equal(probe.controls.sending, undefined);
});

test('a move tapped while another pick saves counts from the tap: the pill names it and sending is held', async () => {
  const saved = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.set' ? saved.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Sonnet');
  // the pick closed the sheet: the pill opens it again
  await click(pill(v)!);
  await click('Agent');
  await click('Codex');
  await flush();
  assert.equal(count(m, 'chat.switch'), 0, 'behind the save');
  assert.equal(probe.pendingAgent, 'codex', 'the chat screen holds a send meanwhile');
  assert.equal(pill(v), 'Model, Codex Confirming switch…');
  await act(async () => saved.resolve({ chosen: true }));
  await flush();
  assert.equal(count(m, 'chat.switch'), 1);
  assert.equal(probe.pendingAgent, undefined);
  assert.equal(pill(v), 'Model, Codex Next message');
});

test('a move waiting behind a pick the Mac refuses is not sent, and that is said', async () => {
  const saved = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.set' ? saved.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Sonnet');
  // the pick closed the sheet: the pill opens it again
  await click(pill(v)!);
  await click('Agent');
  await click('Codex');
  await act(async () => saved.reject(new Error('That model is not available.')));
  await flush();
  assert.equal(count(m, 'chat.switch'), 0);
  assert.deepEqual(v.failures, ['That model is not available. Not switched to Codex.']);
  assert.equal(probe.pendingAgent, undefined);
  assert.equal(pill(v), 'Model, Opus Low');
});

test('two moves waiting behind one save are both counted, the newest shown, and both sent in order', async () => {
  const saved = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.set' ? saved.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Sonnet');
  // the pick closed the sheet: the pill opens it again
  await click(pill(v)!);
  await click('Agent');
  await click('Codex');
  await click('Model, Codex Confirming switch…');
  await click('Agent');
  await click('Gemini');
  await flush();
  assert.equal(probe.pendingAgent, 'acp:x');
  assert.equal(pill(v), 'Model, Gemini Confirming switch…');
  await act(async () => saved.resolve({ chosen: true }));
  await flush();
  assert.deepEqual(
    m.calls.filter(([c]) => c === 'chat.switch').map(([, p]: any) => p.harness),
    ['codex', 'acp:x'],
  );
  assert.equal(probe.pendingAgent, undefined);
});

test('dropping a waiting move back to the agent the chat is already on adds nothing to the Mac’s words', async () => {
  const first = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'chat.switch' ? first.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await click('Model, Codex Confirming switch…');
  await click('Agent');
  await click('Claude Code');
  await act(async () => first.reject(new Error('Codex is not signed in.')));
  await flush();
  assert.deepEqual(v.failures, ['Codex is not signed in.']);
  assert.equal(probe.pendingAgent, undefined);
  assert.equal(pill(v), 'Model, Opus Low');
});

const leave = async () => {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
};
/** The person moves the chat back at the computer. */
const backAtTheMac = (m: ReturnType<typeof mac>) => Object.assign(m.st, { harnessId: 'claude', switching: false, model: 'c1' });

test('picks still queued when the chat is left are sent, and leave nothing over what the Mac says later', async () => {
  const saved = deferred<unknown>();
  const m = mac({ carry: false, over: (method) => (method === 'options.set' ? saved.promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Sonnet');
  // the pick closed the sheet: the pill opens it again
  await click(pill(v)!);
  await click('Agent');
  await click('Codex');
  await leave();
  await act(async () => saved.resolve({ chosen: true }));
  await flush();
  assert.equal(count(m, 'chat.switch'), 1, 'the tap is not lost');
  backAtTheMac(m);
  const again = await mount(m.runtime);
  assert.equal(pill(again), 'Model, Opus Low');
});

test('a chat reopened while its queue is still out is read again when the queue ends', async () => {
  const saved = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'options.set' ? saved.promise : undefined) });
  await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Sonnet');
  await leave();
  const again = await mount(m.runtime);
  const reads = count(m, 'options.get');
  await act(async () => saved.resolve({ chosen: true }));
  await flush();
  assert.ok(count(m, 'options.get') > reads, 'the screen now open reads the answer');
  assert.equal(probe.controls.saving, undefined);
  assert.equal(pill(again), 'Model, Opus Low');
});

test('an answer that arrives after the chat was left keeps no controls for its next visit', async () => {
  const moved = deferred<unknown>();
  const m = mac({ over: (method) => (method === 'chat.switch' ? moved.promise : undefined) });
  await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await leave();
  await act(async () =>
    moved.resolve({ switched: true, controls: { models: CODEX_MODELS, harness: 'Codex', harnessId: 'codex', switching: true } }),
  );
  await flush();
  const slow = mac({ over: (method) => (method === 'options.get' ? new Promise(() => {}) : undefined) });
  const again = await mount(slow.runtime);
  assert.equal(pill(again), undefined, 'nothing shows until this visit reads');
});

test('a move back that is dropped after an earlier move went through is said', async () => {
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  let n = 0;
  const m = mac({ over: (method) => (method === 'chat.switch' ? [first, second][n++].promise : undefined) });
  const v = await mount(m.runtime);
  await click('Model, Opus Low');
  await click('Agent');
  await click('Codex');
  await click('Model, Codex Confirming switch…');
  await click('Agent');
  await click('Gemini');
  await click('Model, Gemini Confirming switch…');
  await click('Agent');
  await click('Claude Code');
  await act(async () => {
    m.st.harnessId = 'codex';
    m.st.switching = true;
    first.resolve({ switched: true });
  });
  await act(async () => second.reject(new Error('Gemini is not signed in.')));
  await flush();
  assert.deepEqual(v.failures, ['Gemini is not signed in. Not switched to Claude Code.']);
});
