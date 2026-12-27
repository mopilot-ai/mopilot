// The one switch sheet, for pairs with a basic harness: it offers the supported context modes, preserves the user's confirmation choices, and says nothing about what the target lacks.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mount, mockTsx } from './support/composer-kit.ts';
import { createElement } from 'react';
import { stubStore } from './support/stubs.ts';

let kind = 'codex';
const familyOf = () => (kind.startsWith('acp:') ? 'acp' : kind);
let session: any;
let vendor: string | null;
let lines: string[];
stubStore({ chatKind: () => kind, chatFamily: familyOf, useStore: () => null });
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    flushSessionPatches: () => {},
    useSession: () => session,
    useSessionField: (id: any, pick: any) => pick(((() => session) as (id: any) => any)(id)),
  },
});
mock.module('../src/harness/controllerChanges.ts', { namedExports: { useControllerChanges: () => lines } });
mock.module('../src/harness/registry.ts', { namedExports: { harnessInfo: () => (vendor ? { vendor } : null) } });
mock.module('../src/session/harness/acp.ts', { namedExports: { basicLabel: (id: string) => id } });
mock.module('../src/session/harness/switch.ts', { namedExports: { targetLabel() {} } });
// the chat's access after the switch (#6336 A1): the flag reads off here; the access decision has its own coverage
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => false } });
let access: any = null;
// the decision itself (src/session/switchAccess.ts) has its own coverage (tests/support/harness-picker-ui/badges.ts);
// here it is a plain fixture, so a case can drive the sheet's own radios and confirm logic around it
mock.module('../src/session/switchAccess.ts', { namedExports: { useSwitchAccess: () => access } });
mock.module('../src/session/harness/select.ts', {
  namedExports: { switchAccountLabel() {}, useChatAccount() {}, useEffectiveSelection() {}, useHarnessAccounts() {} },
});
mockTsx(new URL('../src/components/harnessPicker/HarnessPicker.tsx', import.meta.url), {
  HarnessIcon: ({ h }: any) => `[icon ${h}]`,
  BasicHarnessIcon: () => null,
});
const { SwitchSheet } = await import('../src/components/harnessPicker/SwitchSheet.tsx');
beforeEach(() => {
  kind = 'codex';
  session = { goal: null, queue: [] };
  vendor = 'Anomaly';
  lines = [];
  access = null;
});

test('first-tier → ACP confirms in place, offers summary, and carries queued-message choices', async () => {
  session = { goal: { status: 'active' }, queue: [{ text: 'next' }] };
  lines = ['Chrome stays with this chat'];
  const confirmed: any[] = [];
  let cancelled = 0;
  const m = await mount(
    createElement(SwitchSheet, {
      threadId: 'chat',
      target: 'acp:opencode',
      onCancel: () => cancelled++,
      onConfirm: (c) => confirmed.push(c),
    }),
  );
  assert.match(m.host.textContent!, /Continue on opencode/);
  assert.match(m.host.textContent!, /Your conversation and workspace are sent/);
  assert.doesNotMatch(m.host.textContent!, /goal|Effort|multiple/i);
  assert.match(m.host.textContent!, /Chrome stays/);
  assert.match(m.host.textContent!, /sent to Anomaly/);
  await click($('.ss-more'));
  assert.equal($$('.ss-opt').length, 3);
  await click($$('.ss-opt')[1].querySelector('input'));
  await click($$('.ss-choice')[1].querySelector('input'));
  await click($('.ss-foot .primary'));
  assert.deepEqual(confirmed, [{ mode: 'summary', queued: 'leave', goal: null, effort: null, multiAgent: false }]);
  await click($$('.ss-opt')[2].querySelector('input'));
  await click($$('.ss-opt')[0].querySelector('input'));
  await click($$('.ss-choice')[0].querySelector('input'));
  await click($('.ss-foot .primary'));
  assert.equal(confirmed[1].mode, 'auto');
  assert.equal(confirmed[1].queued, 'send');
  await click($('.ss-foot .ghost'));
  assert.equal(cancelled, 1);
  await m.unmount();
});

test('ACP → another harness offers automatic and workspace only and defaults to automatic', async () => {
  kind = 'acp:kimi';
  vendor = null;
  lines = ['Chrome moves'];
  const confirmed: any[] = [];
  const m = await mount(
    createElement(SwitchSheet, { threadId: 'chat', target: 'claude', onCancel() {}, onConfirm: (c) => confirmed.push(c) }),
  );
  assert.match(m.host.textContent!, /Continue on Claude Code/);
  assert.match(m.host.textContent!, /sent to Claude Code/);
  assert.doesNotMatch(m.host.textContent!, /\[Basic\]|goal|queued messages/);
  await click($('.ss-foot .primary'));
  assert.equal(confirmed[0].mode, 'auto');
  await click($('.ss-more'));
  assert.equal($$('.ss-opt').length, 2);
  await click($$('.ss-opt')[1].querySelector('input'));
  await click($('.ss-foot .primary'));
  assert.equal(confirmed[1].mode, 'workspace');
  assert.match(m.host.textContent!, /Workspace details will be sent/);
  await m.unmount();
});

test('with nothing at risk the sheet confirms once with the default choices and draws nothing', async () => {
  const confirmed: any[] = [];
  const props = { threadId: 'chat', target: 'claude', onCancel() {}, onConfirm: (c: any) => confirmed.push(c) } as const;
  const m = await mount(createElement(SwitchSheet, props));
  assert.equal(m.host.textContent, '');
  assert.deepEqual(confirmed, [{ mode: 'auto', queued: 'send', goal: null, effort: null, multiAgent: false }]);
  await m.unmount();
  // a finished goal and another session's queued message are nothing to decide
  session = { goal: { status: 'complete' }, queue: [{ text: 'wake', sideSession: { id: 'w' } }] };
  const done = await mount(createElement(SwitchSheet, props));
  assert.equal(done.host.textContent, '');
  await done.unmount();
});

test('a queued message or a controller change each keep the sheet; a goal the target cannot carry is not asked about', async () => {
  const props = { threadId: 'chat', target: 'claude', onCancel() {}, onConfirm: () => assert.fail('confirmed') } as const;
  for (const risk of [() => (session = { goal: null, queue: [{ text: 'next' }] }), () => (lines = ['Chrome moves'])]) {
    risk();
    const m = await mount(createElement(SwitchSheet, props));
    assert.match(m.host.textContent!, /Continue on Claude Code/);
    await m.unmount();
    session = { goal: null, queue: [] };
    lines = [];
  }
});

test('a goal the pair cannot carry does not keep the sheet and is not carried', async () => {
  session = { goal: { objective: 'g', status: 'active' }, queue: [] };
  const confirmed: any[] = [];
  const m = await mount(
    createElement(SwitchSheet, { threadId: 'chat', target: 'claude', onCancel() {}, onConfirm: (c: any) => confirmed.push(c) }),
  );
  assert.equal(m.host.textContent, '');
  assert.deepEqual(confirmed, [{ mode: 'auto', queued: 'send', goal: null, effort: null, multiAgent: false }]);
  await m.unmount();
});

test('a basic target opened from one of its models names that model in the title', async () => {
  session = { goal: null, queue: [{ text: 'next' }] };
  const m = await mount(
    createElement(SwitchSheet, {
      threadId: 'chat',
      target: 'acp:opencode',
      model: { id: 'm1', label: 'Kimi K2', efforts: [], defaultEffort: null },
      onCancel() {},
      onConfirm() {},
    } as any),
  );
  assert.match(m.host.textContent!, /Continue on opencode · Kimi K2/);
  await m.unmount();
});

test('a switch that would widen access draws a plain line when carried, and a radio group staying on "stay" cancels, else confirms the tap', async () => {
  // carried: a plain line, no radio group, nothing added to the confirmed choices
  // (another risk, a queued message, keeps the sheet open: a carry alone never blocks the quick path)
  session = { goal: null, queue: [{ text: 'next' }] };
  access = { kind: 'carry', line: 'Access stays Ask' };
  const confirmed: any[] = [];
  let cancelled = 0;
  const m = await mount(
    createElement(SwitchSheet, {
      threadId: 'chat',
      target: 'claude',
      onCancel: () => cancelled++,
      onConfirm: (c: any) => confirmed.push(c),
    }),
  );
  assert.match(m.host.textContent!, /Access stays Ask/);
  assert.equal($('[role="radiogroup"]'), null);
  await click($('.ss-foot .primary'));
  assert.equal('access' in confirmed[0], false, 'a carried row is not a tapped choice');
  await m.unmount();

  // ask/blocked: a radio group defaulting to "stay"; confirming on "stay" cancels rather than switching
  session = { goal: null, queue: [] };
  access = {
    kind: 'ask',
    say: 'This chat has Full access.',
    choices: [
      { id: 'stay', label: 'Stay on Claude Code' },
      { id: 'allow-full-access', label: 'Switch, and keep Full access' },
    ],
  };
  const m2 = await mount(
    createElement(SwitchSheet, {
      threadId: 'chat',
      target: 'claude',
      onCancel: () => cancelled++,
      onConfirm: (c: any) => confirmed.push(c),
    }),
  );
  assert.ok($('[role="radiogroup"]'));
  assert.match(m2.host.textContent!, /This chat has Full access\./);
  await click($('.ss-foot .primary'));
  assert.equal(cancelled, 1, 'the default tap is "stay": confirming it cancels the switch, it does not confirm it');
  assert.equal(confirmed.length, 1, 'still just the earlier carried confirm');
  // tapping the other choice and confirming carries it as the access choice
  const inputs = $$('.ss-choice input');
  await click(inputs[1]);
  await click($('.ss-foot .primary'));
  assert.equal(confirmed.at(-1).access, 'allow-full-access');
  await m2.unmount();
});
