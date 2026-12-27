// The two pills of the composer's bar: the model's name is the last word to be cut, the usual permission has no pill, full access is red, and where the words do not fit a sign stands for them.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, click } from './support/phone/component-kit';
import { styleOf } from './support/phone/composer-kit';

const p = (name: string) => `../mobile/src/${name}`;
const { pillRoom, planPills, permissionTone, usualPermission } = await import(p('presentation/composerPills'));
const { ChatPills, permissionShown } = await import(p('components/ChatPills'));
const { ComposerPills } = await import(p('components/ComposerPills'));
const { light } = await import(p('theme'));
const g = globalThis as any;

let shown: { host: HTMLElement; root: any } | null = null;
async function show(node: any) {
  if (!shown) {
    const host = document.createElement('div');
    document.body.append(host);
    shown = { host, root: createRoot(host) };
  }
  await act(async () => shown!.root.render(node));
  return shown.host;
}
afterEach(async () => {
  if (shown) {
    await act(async () => shown!.root.unmount());
    shown.host.remove();
    shown = null;
  }
  for (const key of ['__phoneWidth', '__phoneFontScale']) delete g[key];
});
const labels = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));

const full = { id: 'full-access', label: 'Full access' };
const auto = { id: 'auto-review', label: 'Auto' };

test('the words that are drawn: the model always, then the permission, then the effort', () => {
  const room = pillRoom(430);
  const cases: [string, object, object | null, number, number, object][] = [
    ['nothing but a model', { model: 'Opus 5.6' }, null, room, 1, { detail: false, permission: 'none' }],
    ['a model and its effort', { model: 'Opus 5.6', detail: 'High' }, null, room, 1, { detail: true, permission: 'none' }],
    [
      'a long name leaves no room for the effort',
      { model: 'Claude Sonnet 5.6 long context', detail: 'Extra high' },
      null,
      room,
      1,
      { detail: false, permission: 'none' },
    ],
    ['the effort gives way to a permission', { model: 'Opus 5.6', detail: 'High' }, full, room, 1, { detail: false, permission: 'words' }],
    ['a short one needs no dot', { model: 'Opus 5.6', detail: 'High' }, auto, 160, 1, { detail: false, permission: 'words' }],
    ['the dot of full access counts', { model: 'Opus 5.6' }, { ...full, label: 'Auto' }, 160, 1, { detail: false, permission: 'sign' }],
    ['a narrow phone', { model: 'Opus 5.6', detail: 'High' }, full, pillRoom(320), 1, { detail: false, permission: 'sign' }],
    ['the largest text', { model: 'Opus 5.6', detail: 'High' }, full, room, 2, { detail: false, permission: 'sign' }],
    [
      'what a move is doing is said before the permission',
      { model: 'Codex', detail: 'Switching…', state: true },
      full,
      room,
      1,
      { detail: true, permission: 'sign' },
    ],
    [
      'and even where it does not fit',
      { model: 'Codex', detail: 'Switching…', state: true },
      null,
      40,
      1,
      { detail: true, permission: 'none' },
    ],
  ];
  for (const [name, words, permission, space, scale, plan] of cases)
    assert.deepEqual(planPills(words, permission, space, scale), plan, name);
  assert.equal(room - pillRoom(390), 40, 'a narrower window takes it all from the pills');
  assert.deepEqual(['default', null, undefined, '', 'auto-review'].map(usualPermission), [true, true, true, true, false]);
  assert.deepEqual(['full-access', 'read-only', 'auto-review'].map(permissionTone), ['bad', 'ink', 'ink']);
});

test('a word that is not drawn is still heard, and each pill opens its own page', async () => {
  g.__phoneWidth = 430;
  const opened: string[] = [];
  const pills = (permission: object | null) =>
    createElement(ComposerPills, {
      words: { model: 'Opus 5.6', detail: 'High' },
      permission,
      openModel: () => opened.push('model'),
      openPermission: () => opened.push('permission'),
    });
  let host = await show(pills(full));
  assert.equal(host.textContent, 'Opus 5.6Full access', 'the effort has given way');
  assert.deepEqual(labels(host), ['Model, Opus 5.6 High', 'Permission, Full access']);
  await click('Permission, Full access');
  await click('Model, Opus 5.6 High');
  assert.deepEqual(opened, ['permission', 'model']);
  const words = [...host.querySelectorAll('span, div')].find((el) => el.textContent === 'Full access' && styleOf(el).color)!;
  assert.equal(styleOf(words).color, light.bad);
  g.__phoneWidth = 320;
  host = await show(pills(full));
  assert.equal(host.textContent, 'Opus 5.6✋', 'no room for the words: the sign');
  assert.deepEqual(labels(host), ['Model, Opus 5.6 High', 'Permission, Full access'], 'which says the same');
  host = await show(pills(null));
  assert.deepEqual(labels(host), ['Model, Opus 5.6 High']);
});

test('the permission worth a pill: what the computer says, or what it said on the last visit; never the usual one', () => {
  const controls = (options: object) => ({ options }) as any;
  const cases: [string, any, any, object | null][] = [
    ['picked here', controls({ permission: 'auto-review', permissionNow: 'auto-review', permissionLabel: 'Auto' }), null, auto],
    [
      'set on the computer, not to be changed from here',
      controls({ permission: null, permissionNow: 'full-access', permissionLabel: 'Full access' }),
      null,
      full,
    ],
    ['the usual one', controls({ permission: 'default', permissionLabel: 'Manual' }), null, null],
    ['an older computer that does not name it', controls({ permission: null, permissionNow: null, permissionLabel: null }), null, null],
    [
      'before the computer has answered, the last visit’s',
      null,
      { model: 'Opus', permission: 'Full access', permissionId: 'full-access' },
      full,
    ],
    [
      'which the answer replaces',
      controls({ permission: 'default', permissionLabel: 'Manual' }),
      { permission: 'Full access', permissionId: 'full-access' },
      null,
    ],
    ['a memory of an older version has words but no id', null, { model: 'Opus', permission: 'Full access' }, null],
    ['nothing known', null, null, null],
  ];
  for (const [name, now, last, permission] of cases) assert.deepEqual(permissionShown(now, last), permission, name);
});

test('the pills of a chat: silent until something is known, then the last visit’s words that open nothing, then the computer’s', async () => {
  g.__phoneWidth = 430;
  let opened = 0;
  const open = { openModel: () => opened++, openPermission: () => opened++ };
  let host = await show(createElement(ChatPills, { controls: null, ...open }));
  assert.equal(host.innerHTML, '');
  const last = { model: 'Opus 5.6', detail: 'High', permission: 'Full access', permissionId: 'full-access' };
  host = await show(createElement(ChatPills, { controls: null, ...open, last }));
  assert.deepEqual(labels(host), ['Model, Opus 5.6 High', 'Permission, Full access']);
  await click('Model, Opus 5.6 High');
  await click('Permission, Full access');
  assert.equal(opened, 0);
  const controls: any = {
    harness: 'claude',
    harnesses: [
      { id: 'claude', label: 'Claude Code' },
      { id: 'codex', label: 'Codex' },
    ],
    options: {
      models: [{ id: 'm', label: 'Opus 5.6', efforts: [{ id: 'high', label: 'High' }] }],
      model: 'm',
      effort: 'high',
      permissions: [],
      permission: 'default',
      permissionLabel: 'Manual',
    },
    saving: false,
  };
  const row = () => host.firstElementChild!;
  host = await show(createElement(ChatPills, { controls, ...open, last }));
  assert.deepEqual(labels(host), ['Model, Opus 5.6 High'], 'the usual permission again: its pill is gone');
  await click('Model, Opus 5.6 High');
  assert.equal(opened, 1);
  assert.deepEqual([styleOf(row()).opacity, row().getAttribute('aria-live')], [1, 'none']);
  host = await show(createElement(ChatPills, { controls: { ...controls, saving: true }, ...open }));
  assert.equal(styleOf(row()).opacity, 0.6, 'quieter while a pick is on its way');
  host = await show(createElement(ChatPills, { controls, ...open, pendingAgent: 'codex' }));
  assert.match(labels(host)[0]!, /^Model, Codex /, 'a move to another agent is named at the tap');
  assert.deepEqual([styleOf(row()).opacity, row().getAttribute('aria-live')], [1, 'polite'], 'and said aloud');
  host = await show(createElement(ChatPills, { controls: null, ...open, pendingAgent: 'acp:kimi' }));
  assert.match(labels(host)[0]!, /^Model, Kimi/i, 'an agent the computer has not listed yet');
});
