// What + offers: the rows that work for this message and this chat, each with what it is set to, and where each leads.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { mountComposer, unmountComposers } from './support/phone/composer-kit';
import { fakeDraft } from './support/phone/drafts';
import { fakeMedia, scripted } from './support/phone/m3';

const threadPath = '../mobile/src/screens/Thread';
const linkPath = '../mobile/src/macLink';
const { Thread } = await import(threadPath);
const { MacLinkProvider } = await import(linkPath);
const macState = { phase: 'online', selectedPair: 'p', pairs: [{ pairId: 'p', name: 'Studio Mac' }], presence: {} };
afterEach(unmountComposers);

/** The menu's rows as a screen reader names them. */
const rows = (host: ParentNode = document) => [...host.querySelectorAll('[role="menuitem"]')].map((row) => row.getAttribute('aria-label'));

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('what a message can carry comes first, then what the chat runs with; a row leaves the menu and opens its page', async () => {
  const opened: string[] = [];
  const open = (name: string) => () => opened.push(name);
  const v = await mountComposer({
    menu: {
      skills: open('skills'),
      model: { value: 'Opus 5.5', open: open('model') },
      permission: { open: open('permission') },
      computer: { value: 'JO’s MacBook Pro', open: open('computer') },
    },
  });
  await click('Add to session');
  assert.deepEqual(rows(), ['Camera', 'Photos', 'Files', 'Skills', 'Model, Opus 5.5', 'Permission', 'Computer, JO’s MacBook Pro']);
  for (const row of ['Skills', 'Model, Opus 5.5', 'Permission', 'Computer, JO’s MacBook Pro']) {
    if (!rows().length) await click('Add to session');
    await click(row);
    assert.deepEqual(rows(), [], `${row}: the menu goes`);
  }
  assert.deepEqual(opened, ['skills', 'model', 'permission', 'computer']);
  await v.done();
});

test('a message that carries all it can says so on the rows that would add more, and they do nothing', async () => {
  const { media, log } = fakeMedia();
  const v = await mountComposer({ media, held: 10, menu: { skills: () => {} } });
  await click('Add to session');
  assert.deepEqual(rows(), ['Camera, Up to ten files', 'Photos, Up to ten files', 'Files, Up to ten files', 'Skills']);
  const camera = v.button('Camera, Up to ten files')!;
  assert.equal(camera.disabled, true);
  assert.deepEqual(log, []);
});

const follow = { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [] };
function chat(
  methods: string[],
  extra: Record<string, unknown> = {},
  rows = [{ id: 'default', label: 'Ask', detail: 'Ask first' }],
  current = 'default',
) {
  const { runtime } = scripted((m) => {
    if (m === 'machine.hello') return { capabilities: { methods, permissionCeiling: 'auto-review' } };
    if (m === 'chat.follow') return follow;
    if (m === 'options.get')
      return {
        models: [{ id: 'm1', label: 'M1', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low' }],
        model: 'm1',
        effort: 'low',
        harness: 'Claude Code',
        harnessId: 'claude',
        permission: { value: current, rows },
      };
    return undefined;
  });
  let draft = '';
  const render = (more: Record<string, unknown> = {}) =>
    createElement(
      MacLinkProvider,
      { state: macState },
      createElement(Thread, {
        runtime,
        chatId: 'c',
        back: () => {},
        drafts: fakeDraft(draft, { set: (t: string) => (draft = t) }),
        media: fakeMedia().media,
        ...extra,
        ...more,
      }),
    );
  return { render, draft: () => draft, setDraft: (t: string) => (draft = t) };
}

test('in a chat it offers Permission only where the phone may set it, the computer where the chat runs, and Skills only where the computer lists them', async () => {
  const full = chat(['options.get', 'options.set', 'commands.list'], { where: (page: string) => opened.push(page) });
  const opened: string[] = [];
  const v = await mount(full.render());
  await click('Add to session');
  assert.deepEqual(rows(v.host), ['Camera', 'Photos', 'Files', 'Skills', 'Model, M1', 'Permission, Ask', 'Computer, Studio Mac']);
  await click('Skills');
  assert.equal(full.draft(), '$', 'it types the sign that opens the list of skills');
  full.setDraft('Fix this');
  await v.render(full.render());
  await click('Add to session');
  await click('Skills');
  assert.equal(full.draft(), 'Fix this $');
  await click('Add to session');
  await click('Computer, Studio Mac');
  assert.deepEqual(opened, ['computer:p']);
  await click('Add to session');
  await click('Permission, Ask');
  assert.match(v.host.textContent!, /Ask first/, 'the sheet the header’s own row opens');
  await v.done();

  const offered = async (...args: Parameters<typeof chat>) => {
    const w = await mount(chat(...args).render());
    await click('Add to session');
    const found = rows(w.host).slice(3);
    await w.done();
    return found;
  };
  assert.deepEqual(await offered(['options.get']), ['Model, M1'], 'an older computer, and a chat with nowhere to go');
  assert.deepEqual(
    await offered(['options.get', 'commands.list']),
    ['Skills', 'Model, M1'],
    'it lists permissions and cannot set them from here',
  );
  assert.deepEqual(
    await offered(['options.get', 'options.set'], {}, undefined, ''),
    ['Model, M1', 'Permission'],
    'it does not name the current one: the row has no value',
  );
  assert.deepEqual(await offered(['options.get', 'options.set'], {}, []), ['Model, M1'], 'it can set them and lists none');
});
