// The small pieces of the new look in the states a normal screen seldom shows: the largest text, a state in the header line, a pill with room for its sign alone, a menu outside iOS, a changed accessibility setting.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { HeadLine } = await at('components/HeadLine');
const { PageHeader } = await at('components/PageHeader');
const { QuietRow } = await at('components/QuietRow');
const { SheetHeader } = await at('components/SheetFrame');
const { ModelPill, PermissionPill } = await at('components/ComposerParts');
const { FoldRow, FamilyFold } = await at('components/HomeSections');
const { ViewMenu } = await at('components/ViewMenu');
const { LinkText, PlainLinks } = await at('components/MarkdownInline');
const { GlassButton } = await at('ui/ds/Glass');
const { Popover, PopoverRow } = await at('ui/ds/Popover');
const { useHeaderMargin } = await at('ui/ds/tokens');
const { light } = await at('theme');

const g = globalThis as any;
const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  for (const name of ['__phoneFontScale', '__phonePlatform', '__phoneWidth', '__actionSheet', '__openedUrls', '__linkFails'])
    delete g[name];
});
async function draw(node: any, scale?: number) {
  if (scale) g.__phoneFontScale = scale;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  return host;
}
const LARGE = 2.4;
const words = (host: Element, text: string) => [...host.querySelectorAll('span')].find((n) => n.textContent === text) as HTMLElement;
const lines = (el: Element) => el.getAttribute('numberoflines') ?? el.getAttribute('numberOfLines');
const style = (el: Element | null) => JSON.parse((el as HTMLElement).dataset.style ?? '{}');
const button = (host: Element, label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label) as HTMLButtonElement;
const tap = (el: HTMLElement) => act(async () => el.click());

test('the line under a chat’s title is one line, with a dot when it says what is wrong; the largest text gives it two', async () => {
  const line = (state: boolean) =>
    createElement(HeadLine, { text: 'Claude Code · Studio Mac', state, place: 'Runs on Studio Mac', onPress() {} });
  const usual = await draw(line(false));
  assert.equal(lines(words(usual, 'Claude Code · Studio Mac')), '1');
  const dots = (host: HTMLElement) => [...host.querySelectorAll('[data-style]')].filter((n) => style(n).width === 6).length;
  assert.equal(dots(usual), 0);
  const large = await draw(line(true), LARGE);
  assert.equal(lines(words(large, 'Claude Code · Studio Mac')), '2');
  assert.equal(dots(large), 1);
});

test('a page’s title stands beside its controls, and under them with room for more lines at the largest text', async () => {
  const page = createElement(PageHeader, { title: 'Fix the build', subtitle: 'MoPilot', left: createElement('i', { id: 'back' }) });
  const usual = await draw(page);
  const row = (host: HTMLElement) => host.querySelector('#back')!.parentElement!;
  assert.equal(row(usual).textContent, 'Fix the buildMoPilot');
  assert.deepEqual([lines(words(usual, 'Fix the build')), lines(words(usual, 'MoPilot'))], ['1', '1']);
  const large = await draw(page, LARGE);
  assert.equal(row(large).textContent, '', 'the row keeps the controls');
  assert.deepEqual([lines(words(large, 'Fix the build')), lines(words(large, 'MoPilot'))], ['3', '2']);
  // a page without words has none to move
  assert.equal((await draw(createElement(PageHeader, { left: null }), LARGE)).textContent, '');
});

test('a quiet line is red when something did not work and wraps at the largest text; a sheet’s title makes room for the control beside it', async () => {
  const quiet = await draw(createElement(QuietRow, { line: 'Ran npm test', onPress() {} }));
  assert.deepEqual([lines(words(quiet, 'Ran npm test')), style(words(quiet, 'Ran npm test')).color], ['1', light.ink2]);
  const bad = await draw(createElement(QuietRow, { line: 'npm test failed', bad: true, onPress() {} }), LARGE);
  assert.deepEqual([lines(words(bad, 'npm test failed')), style(words(bad, 'npm test failed')).color], ['3', light.bad]);
  const sheet = await draw(createElement(SheetHeader, { title: 'Changes', onClose() {}, right: createElement('i', null, 'Done') }), LARGE);
  assert.equal(lines(words(sheet, 'Changes')), '3');
  assert.equal(style(words(sheet, 'Changes').parentElement).paddingHorizontal, 96);
});

test('a pill says the model with a quieter second word, and the permission by its words or, where they do not fit, by a sign', async () => {
  const model = await draw(createElement(ModelPill, { model: 'Opus 5.6', detail: 'High', onPress() {} }));
  assert.equal(model.textContent, 'Opus 5.6High');
  assert.equal((await draw(createElement(ModelPill, { model: 'Opus 5.6', onPress() {} }))).textContent, 'Opus 5.6');
  const pill = (id: string, label: string, shown: boolean) =>
    draw(createElement(PermissionPill, { id, label, words: shown, onPress() {} }));
  const sign = (host: HTMLElement) => host.querySelector('[data-symbol]')?.getAttribute('data-symbol') ?? null;
  const full = await pill('full-access', 'Full access', true);
  assert.deepEqual([full.textContent, style(words(full, 'Full access')).color, sign(full)], ['Full access', light.bad, null]);
  assert.equal(style(words(await pill('read-only', 'Read only', true), 'Read only')).color, light.ink);
  assert.equal(sign(await pill('full-access', 'Full access', false)), 'exclamationmark.shield');
  assert.equal(sign(await pill('read-only', 'Read only', false)), 'hand.raised');
});

test('a fold row names its section to a screen reader and turns its chevron; a plain one has neither', async () => {
  const taps: string[] = [];
  const row = (more: object) => draw(createElement(FoldRow, { label: 'Quiet (3)', onPress: () => taps.push('row'), ...more }));
  const symbol = (host: HTMLElement) => host.querySelector('[data-symbol]')?.getAttribute('data-symbol') ?? null;
  const open = await row({ of: 'Web', open: true });
  assert.equal(symbol(open), 'chevron.up');
  assert.match(open.querySelector('button')!.getAttribute('aria-label')!, /Quiet \(3\).*Web/);
  assert.equal(symbol(await row({ open: false })), 'chevron.down');
  const plain = await row({});
  assert.equal(symbol(plain), null);
  await tap(button(plain, 'Quiet (3)'));
  assert.deepEqual(taps, ['row']);
  const one = await draw(createElement(FamilyFold, { count: 1, open: false, onPress() {} }));
  const more = await draw(createElement(FamilyFold, { count: 2, open: true, state: 'Needs you', disabled: true, onPress() {} }));
  assert.equal(one.querySelector('button')!.getAttribute('aria-label'), '1 sub-chat');
  assert.equal(more.querySelector('button')!.getAttribute('aria-label'), '2 sub-chats, Needs you');
});

test('outside iOS there is no system menu: a tap on View changes between the two layouts', async () => {
  g.__phonePlatform = 'android';
  const chosen: string[] = [];
  const menu = (layout: string) =>
    draw(
      createElement(ViewMenu, { view: { layout, chooseLayout: (next: string) => chosen.push(next), computer: null, chooseComputer() {} } }),
    );
  await tap(button(await menu('project'), 'View'));
  await tap(button(await menu('state'), 'View'));
  assert.deepEqual(chosen, ['state', 'project']);
});

test('with more than one computer the view menu holds them too, each a tap, and all of them again', async () => {
  const chosen: (string | null)[] = [];
  const computers = [
    { id: 'local', name: 'Studio Mac' },
    { id: 'h1', name: 'Build box' },
  ];
  const host = await draw(
    createElement(ViewMenu, {
      view: { layout: 'project', chooseLayout() {}, computers, computer: 'local', chooseComputer: (id: string | null) => chosen.push(id) },
    }),
  );
  const entry = (name: string) =>
    [...host.querySelectorAll('[role="menuitemcheckbox"]')].find((n) => n.textContent === name) as HTMLElement;
  await tap(button(host, 'View'));
  assert.equal(entry('Studio Mac').getAttribute('aria-checked'), 'true');
  await tap(entry('Build box'));
  if (!entry('All computers')) await tap(button(host, 'View'));
  await tap(entry('All computers'));
  assert.deepEqual(chosen, ['h1', null]);
});

test('a link opens what it names, offers its menu on a long press where the system has one, and in a quote is only words', async () => {
  const link = (url: string) => createElement(LinkText, { url, color: '#000000', children: 'the notes' });
  const host = await draw(link('https://example.com/a'));
  g.__linkFails = true;
  await tap(host.querySelector('[role="link"]')!);
  assert.deepEqual(g.__openedUrls, ['https://example.com/a'], 'a refusal of the system is quiet');
  g.__openedUrls = [];
  await tap((await draw(link('file:///etc/hosts'))).querySelector('[role="link"]')!);
  assert.deepEqual(g.__openedUrls, [], 'a link the phone does not open does nothing');
  const quoted = await draw(createElement(PlainLinks.Provider, { value: true }, link('https://example.com/a')));
  assert.deepEqual([quoted.querySelector('[role="link"]'), quoted.textContent], [null, 'the notes']);
});

test('a glass button says what its badge means and stands back while it cannot be used', async () => {
  const usual = await draw(createElement(GlassButton, { label: 'Menu', badge: true, value: 'Update ready', onPress() {} }, 'x'));
  assert.equal(button(usual, 'Menu').getAttribute('aria-valuetext'), 'Update ready');
  assert.equal(style(button(usual, 'Menu')).opacity, 1);
  const off = await draw(createElement(GlassButton, { label: 'Menu', disabled: true, onPress() {} }, 'x'));
  assert.deepEqual([button(off, 'Menu').disabled, style(button(off, 'Menu')).opacity], [true, 0.45]);
});

test('a popover looks for its rows inside groups and skips what is no row; a row outside one still works', async () => {
  const rows = [
    'only words',
    createElement('div', { key: 'group' }, createElement(PopoverRow, { label: 'Permissions and approvals', value: 'Full access' })),
    createElement('hr', { key: 'line' }),
    createElement(PopoverRow, { key: 'bare', value: 'Medium' }),
  ];
  const host = await draw(
    createElement(Popover, { open: true, onClose() {}, anchor: { x: 20, y: 600, width: 44, height: 44 }, grow: 'up-right' }, ...rows),
  );
  const under = words(host, 'Full access');
  assert.equal(under.parentElement, words(host, 'Permissions and approvals').parentElement, 'it has no room beside its label');
  assert.equal(words(host, 'Medium').parentElement?.children.length, 2, 'then every value stands under its label');
  let pressed = 0;
  const alone = await draw(createElement(PopoverRow, { label: 'Rename', onPress: () => pressed++ }));
  await tap(button(alone, 'Rename'));
  assert.equal(pressed, 1);
  await tap(button(await draw(createElement(PopoverRow, { label: 'Nothing' })), 'Nothing'));
});

test('the header’s side margin follows the width of the window', async () => {
  const seen: number[] = [];
  const Probe = () => (seen.push(useHeaderMargin()), null);
  await draw(createElement(Probe));
  g.__phoneWidth = 440;
  await draw(createElement(Probe));
  assert.deepEqual([seen[0], seen.at(-1)], [16, 20]);
});
