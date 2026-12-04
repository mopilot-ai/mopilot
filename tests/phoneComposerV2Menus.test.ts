// The rebuilt phone's / and @ menus (plan R6): the rows card with a heading per kind, the classic menu's labels, empty, loading and error lines, skill chips, and the pure row helpers behind it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const menusPath = '../mobile/src/ui/composer/Menus';
const cardPath = '../mobile/vendor/orca/composer/menus/ComposerMenu';
const shimPath = '../mobile/src/components/ComposerMenu';
const rowsPath = '../mobile/vendor/orca/composer/menus/composer-menu-rows';
const copyPath = '../mobile/src/ui/composer/copy';
const phone = mockPhoneUi();
const { Menus, menuRows } = await import(menusPath);
const { ComposerMenu: RowsCard } = await import(cardPath);
const { ComposerMenu: ShimMenu, ClassicComposerMenu } = await import(shimPath);
const { MENU_ROWS_PER_GROUP, boundedMenuItems, narrowedMenuItems, leadingSkillToken, draftAfterSkillEdit } = await import(rowsPath);
const { copy, COPY_KEYS } = await import(copyPath);

after(() => phone.set('classic'));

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
const command = (name: string, o: object = {}) => ({ name, description: '', hint: '', skill: false, as: 'text', ...o });
const slash = (rows: any[], o: object = {}) => ({ kind: 'slash', rows, status: 'ready', error: null, ...o });
const mention = (rows: any[], o: object = {}) => ({ kind: 'mention', rows, status: 'ready', error: null, ...o });
const labels = (host: HTMLElement) => [...host.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('aria-label'));
const headings = (host: HTMLElement) => [...host.querySelectorAll('[role="header"]')].map((h) => h.textContent);
const props = (over: Record<string, unknown> = {}) => ({ menu: null, skills: [], pick: () => {}, removeSkill: () => {}, ...over });

test('boundedMenuItems keeps ten rows per group, narrowedMenuItems prefers one kind unless it is empty', () => {
  const many = (kind: string, n: number) => Array.from({ length: n }, (_, i) => ({ kind, id: `${kind}${i}` }));
  const all = [...many('command', 12), ...many('skill', 3)];
  const bounded = boundedMenuItems(all);
  assert.equal(bounded.filter((r: any) => r.kind === 'command').length, MENU_ROWS_PER_GROUP);
  assert.equal(bounded.filter((r: any) => r.kind === 'skill').length, 3);
  assert.deepEqual(boundedMenuItems([]), []);
  const mixed = [...many('command', 2), ...many('skill', 2)];
  assert.deepEqual(narrowedMenuItems(mixed, 'skill'), many('skill', 2));
  assert.deepEqual(narrowedMenuItems(many('command', 2), 'skill'), many('command', 2), 'no skill: show them all');
  assert.deepEqual(narrowedMenuItems(mixed, null), mixed);
});

test('a skill token leads the draft only when a space follows it, and an edit that deletes it takes the token away', () => {
  const tokens = new Set(['/pdf']);
  assert.equal(leadingSkillToken('/pdf summarize', tokens), '/pdf');
  assert.equal(leadingSkillToken('/pdf', tokens), null, 'no space yet');
  assert.equal(leadingSkillToken(' /pdf x', tokens), null, 'the space comes first');
  assert.equal(leadingSkillToken('/doc x', tokens), null, 'not a skill');
  assert.equal(draftAfterSkillEdit('/pdf hello', '/pdf hello!', '/pdf'), '/pdf hello!', 'typing keeps the token');
  assert.equal(draftAfterSkillEdit('/pdf hello', 'hello', '/pdf'), 'hello', 'deleting the token leaves the words');
  assert.equal(draftAfterSkillEdit('/pdf hello', '/pd', '/pdf'), '/pd', 'a shorter edit that is not the token alone is kept as typed');
});

test('menuRows: commands then skills, chats then files, with the classic labels, and nothing for no menu', () => {
  assert.deepEqual(menuRows(null).rows, []);
  const m = menuRows(
    slash([
      command('review', { description: 'Review the changes', hint: '[focus]' }),
      command('pdf', { skill: true, as: 'skill', description: 'Read PDF files' }),
      command('compact'),
      command('docx', { skill: true, as: 'skill' }),
    ]),
  );
  assert.deepEqual(
    m.rows.map((r: any) => [r.kind, r.label]),
    [
      ['command', 'Command /review, Review the changes'],
      ['command', 'Command /compact'],
      ['skill', 'Skill /pdf, Read PDF files'],
      ['skill', 'Skill /docx'],
    ],
  );
  assert.equal(m.original.get('command:compact').name, 'compact');
  assert.equal((m.rows[0] as any).argumentHint, '[focus]');
  assert.equal((m.rows[1] as any).argumentHint, undefined);
  assert.equal((m.rows[3] as any).description, null);

  const at = menuRows(
    mention([
      { kind: 'file', path: 'src/price.ts', name: 'price.ts', directory: false },
      { kind: 'chat', id: 'claude:abc', title: 'Kyoto trip' },
      { kind: 'file', path: 'src', name: 'src', directory: true },
    ]),
  );
  assert.deepEqual(
    at.rows.map((r: any) => [r.kind, r.label]),
    [
      ['chat', 'Chat Kyoto trip'],
      ['file', 'File src/price.ts'],
      ['file', 'Folder src'],
    ],
  );
  assert.equal((at.rows[2] as any).path, 'src/', 'a folder reads as one');
  assert.equal(at.original.get('chat:claude:abc').title, 'Kyoto trip');
  assert.equal(at.original.get('file:src').directory, true);
});

test('the / menu lists commands and skills under their headings, the first row selected, and a pick hands back the classic row', async () => {
  const picked: unknown[] = [];
  const rows = [
    command('review', { description: 'Review the changes', hint: '[focus]' }),
    command('compact'),
    command('pdf', { skill: true, as: 'skill', description: 'Read PDF files' }),
  ];
  const v = await mount(createElement(Menus, props({ menu: slash(rows), pick: (r: unknown) => picked.push(r) })));
  assert.equal(v.host.querySelector('[role="menu"]')!.getAttribute('aria-label'), copy('composer.slash.title'));
  assert.deepEqual(labels(v.host), ['Command /review, Review the changes', 'Command /compact', 'Skill /pdf, Read PDF files']);
  assert.deepEqual(headings(v.host), ['Commands', 'Skills']);
  assert.match(v.host.textContent!, /\/review/);
  assert.match(v.host.textContent!, /\[focus\]/);
  assert.match(v.host.textContent!, /Read PDF files/);
  const items = [...v.host.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(
    items.map((r) => r.getAttribute('aria-selected')),
    ['true', 'false', 'false'],
  );
  await act(async () => (items[2] as HTMLElement).click());
  assert.deepEqual(picked, [rows[2]]);
  await v.done();
});

test('the / menu with one row, with no rows, while loading and when the computer fails', async () => {
  const one = await mount(createElement(Menus, props({ menu: slash([command('compact')]) })));
  assert.deepEqual(labels(one.host), ['Command /compact']);
  assert.deepEqual(headings(one.host), ['Commands']);
  await one.done();

  const none = await mount(createElement(Menus, props({ menu: slash([]) })));
  assert.deepEqual(labels(none.host), []);
  assert.match(none.host.textContent!, /No command matches\./);
  assert.equal(none.host.querySelector('[role="alert"]'), null);
  await none.done();

  const loading = await mount(createElement(Menus, props({ menu: slash([], { status: 'loading' }) })));
  assert.match(loading.host.textContent!, /Loading…/);
  await loading.done();

  // rows still on their way cannot be picked yet
  const picked: unknown[] = [];
  const waiting = await mount(
    createElement(Menus, props({ menu: slash([command('compact')], { status: 'loading' }), pick: (r: unknown) => picked.push(r) })),
  );
  const row = waiting.host.querySelector('[role="menuitem"]') as HTMLButtonElement;
  assert.equal(row.disabled, true);
  assert.equal(row.getAttribute('aria-disabled'), 'true');
  await waiting.done();

  const failed = await mount(createElement(Menus, props({ menu: slash([], { status: 'error', error: 'Could not read the commands.' }) })));
  assert.equal(failed.host.querySelector('[role="alert"]')!.textContent, 'Could not read the commands.');
  assert.doesNotMatch(failed.host.textContent!, /No command matches/, 'an error is not an empty list');
  await failed.done();
});

test('the @ menu lists chats under Chats and files under Files, a long list is not cut, and an empty one says so', async () => {
  const picked: any[] = [];
  const rows = [
    { kind: 'chat', id: 'claude:abc', title: 'Kyoto trip' },
    { kind: 'file', path: 'src/price.ts', name: 'price.ts', directory: false },
    { kind: 'file', path: 'src', name: 'src', directory: true },
  ];
  const v = await mount(createElement(Menus, props({ menu: mention(rows), pick: (r: unknown) => picked.push(r) })));
  assert.equal(v.host.querySelector('[role="menu"]')!.getAttribute('aria-label'), 'Chats and files');
  assert.deepEqual(labels(v.host), ['Chat Kyoto trip', 'File src/price.ts', 'Folder src']);
  assert.deepEqual(headings(v.host), ['Chats', 'Files']);
  await act(async () => (v.host.querySelector('[aria-label="Folder src"]') as HTMLElement).click());
  await act(async () => (v.host.querySelector('[aria-label="Chat Kyoto trip"]') as HTMLElement).click());
  assert.deepEqual(picked, [rows[2], rows[0]]);
  await v.done();

  const many = Array.from({ length: 40 }, (_, i) => ({ kind: 'file', path: `f${i}.ts`, name: `f${i}.ts`, directory: false }));
  const long = await mount(createElement(Menus, props({ menu: mention(many) })));
  assert.equal(labels(long.host).length, 40);
  assert.equal(headings(long.host).length, 1, 'one heading for the whole group');
  await long.done();

  const empty = await mount(createElement(Menus, props({ menu: mention([]) })));
  assert.match(empty.host.textContent!, /No file matches\./);
  await empty.done();
  const loading = await mount(createElement(Menus, props({ menu: mention([], { status: 'loading' }) })));
  assert.match(loading.host.textContent!, /Loading…/);
  await loading.done();
});

test('the skills the next message carries are chips that remove themselves', async () => {
  const removed: string[] = [];
  const v = await mount(createElement(Menus, props({ skills: ['pdf', 'docx'], removeSkill: (n: string) => removed.push(n) })));
  assert.equal(v.host.querySelector('[role="menu"]'), null, 'chips need no menu');
  assert.match(v.host.textContent!, /\/pdf ×/);
  await click('Remove skill docx');
  await click('Remove skill pdf');
  assert.deepEqual(removed, ['docx', 'pdf']);
  await v.done();
  const none = await mount(createElement(Menus, props()));
  assert.equal(none.host.querySelectorAll('button').length, 0);
  await none.done();
});

test('the shim draws the classic menu until the v2 UI is on, then the rows card', async () => {
  const menu = slash([command('review', { description: 'Review the changes' })]);
  const classic = await mount(createElement(ShimMenu, props({ menu })));
  assert.deepEqual(labels(classic.host), ['Command /review, Review the changes']);
  assert.deepEqual(headings(classic.host), [], 'the classic list has no headings');
  await classic.done();
  assert.equal(typeof ClassicComposerMenu, 'function');
  phone.set('v2');
  try {
    const v2 = await mount(createElement(ShimMenu, props({ menu })));
    assert.deepEqual(labels(v2.host), ['Command /review, Review the changes']);
    assert.deepEqual(headings(v2.host), ['Commands']);
    await v2.done();
  } finally {
    phone.set('classic');
  }
});

test('every word of the menus comes from the catalog', () => {
  for (const key of [
    'composer.slash.title',
    'composer.slash.empty',
    'composer.slash.loading',
    'composer.mention.label',
    'composer.mention.empty',
    'composer.mention.loading',
    'composer.heading.chat',
  ])
    assert.ok(COPY_KEYS.includes(key), key);
  assert.equal(copy('composer.removeSkill', { name: 'pdf' }), 'Remove skill pdf');
});

test('the rows card names where a reported skill lives and passes its scroll setting on', async () => {
  const picked: string[] = [];
  const skill = {
    kind: 'skill',
    id: 'skill:pdf',
    name: 'pdf',
    token: '/pdf',
    description: null,
    location: 'plugin: docs',
    label: 'Skill /pdf, plugin: docs',
  };
  const v = await mount(createElement(RowsCard, { rows: [skill], nestedScrollEnabled: true, onPick: (r: any) => picked.push(r.id) }));
  assert.match(v.host.textContent!, /plugin: docs/);
  await click('Skill /pdf, plugin: docs');
  assert.deepEqual(picked, ['skill:pdf']);
  await v.done();
});
