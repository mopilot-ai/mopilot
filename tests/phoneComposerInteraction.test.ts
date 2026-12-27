// The list a / or an @ opens above the composer: one line for each thing it offers, five in sight, taps that keep the keyboard, and words where there is nothing to list; and the skills a message carries.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, click, flush } from './support/phone/component-kit';
import { styleOf } from './support/phone/composer-kit';

const menuPath = '../mobile/src/components/ComposerMenu';
const { ComposerMenu, SkillChips } = await import(menuPath);
const g = globalThis as any;
g.__phoneHeight = 926;
afterEach(() => {
  delete g.__phoneFontScale;
  delete g.__phoneReduceMotion;
});

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const command = (name: string, over: object = {}) => ({
  name,
  description: '',
  hint: '',
  kind: 'command' as const,
  as: 'text' as const,
  skill: false,
  ...over,
});
const list = (rows: unknown[], over: object = {}, pick: (row: unknown) => void = () => {}) =>
  createElement(ComposerMenu, { menu: { kind: 'slash', status: 'ready', error: null, rows, ...over }, pick });

test('it shows five rows and scrolls to the rest; a tap picks one and leaves the keyboard up', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => command(`c${i}`));
  const picked: unknown[] = [];
  const v = await mount(list(rows, {}, (row) => picked.push(row)));
  const flat = v.host.querySelector('[data-flat-list]')!;
  assert.equal(flat.getAttribute('data-keyboard-taps'), 'handled');
  assert.deepEqual(styleOf(flat), { maxHeight: 5 * 44 + 12, flexGrow: 0 });
  await click('Command /c19');
  assert.deepEqual(picked, [rows[19]]);
  await v.done();
  g.__phoneFontScale = 2;
  const large = await mount(list(rows));
  assert.equal(
    Math.round(styleOf(large.host.querySelector('[data-flat-list]')).maxHeight),
    259,
    'larger rows take no more of what the keyboard leaves: 28% of the screen',
  );
  await large.done();
});

test('a row says what it is on one line, and to a screen reader what kind of thing it is', async () => {
  const cases: [string, unknown, string, string][] = [
    [
      'a command',
      command('review', { description: 'Reviews the change', hint: '[pr]' }),
      'Command /review, Reviews the change',
      '/review [pr]Reviews the change',
    ],
    ['a skill', command('pdf', { skill: true }), 'Skill /pdf', '/pdf'],
    ['a chat', { kind: 'chat', id: 'c1', title: 'Fix the build' }, 'Chat Fix the build', 'Fix the buildChat'],
    ['a file', { kind: 'file', name: 'a.ts', path: 'src/a.ts' }, 'File src/a.ts', 'a.tssrc/a.ts'],
    ['one at the top', { kind: 'file', name: 'a.ts', path: 'a.ts' }, 'File a.ts', 'a.ts'],
    ['a folder', { kind: 'file', name: 'src', path: 'src', directory: true }, 'Folder src', 'src/'],
  ];
  for (const [name, row, said, shown] of cases) {
    const v = await mount(list([row]));
    const item = v.host.querySelector('[role="menuitem"]')!;
    assert.equal(item.getAttribute('aria-label'), said, name);
    assert.equal(item.textContent, shown, name);
    await v.done();
  }
});

test('with nothing to list it says why: still loading, no match, or what went wrong; rows of the last list wait for the next', async () => {
  for (const [over, says] of [
    [{ status: 'loading' }, 'Loading…'],
    [{}, 'No matches'],
    [{ status: 'failed', error: 'Your computer could not list them.' }, 'Your computer could not list them.'],
  ] as const) {
    const v = await mount(list([], over));
    assert.equal(v.host.textContent, says);
    assert.equal(v.host.querySelector('[role="menu"]')!.getAttribute('aria-label'), 'Commands');
    await v.done();
  }
  const files = await mount(list([], { kind: 'mention' }));
  assert.equal(files.host.querySelector('[role="menu"]')!.getAttribute('aria-label'), 'Chats and files');
  await files.done();
  const old = await mount(list([command('old')], { status: 'loading' }));
  assert.equal((old.host.querySelector('[role="menuitem"]') as HTMLButtonElement).disabled, true);
  await old.done();
});

test('it comes up out of the composer, and stands still under Reduce Motion', async () => {
  const up = await mount(list([command('a')]));
  assert.ok(styleOf(up.host.querySelector('[data-style]')).animationName);
  await up.done();
  g.__phoneReduceMotion = true;
  const still = await mount(list([command('a')]));
  assert.equal(styleOf(still.host.querySelector('[data-style]')).animationName, undefined);
  await still.done();
});

test('the skills a message carries are chips, and a tap takes one out', async () => {
  const removed: string[] = [];
  const none = await mount(createElement(SkillChips, { skills: [], remove: () => {} }));
  assert.equal(none.host.innerHTML, '');
  await none.done();
  const v = await mount(createElement(SkillChips, { skills: ['pdf', 'xlsx'], remove: (name: string) => removed.push(name) }));
  assert.match(v.host.textContent!, /\/pdf/);
  await click('Remove skill xlsx');
  assert.deepEqual(removed, ['xlsx']);
  await v.done();
});
