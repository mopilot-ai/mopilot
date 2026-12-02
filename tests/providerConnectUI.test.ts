// A harness's providers in Settings (src/components/harness/basic/ProviderConnect.tsx, AddProviderDialog.tsx) and the models its
// server lists (src/session/harness/providerModels.ts): the Account section names what works now, Add provider lists every provider with one
// Connect (a browser sign-in, or a key in its own row), a failure says so once, and a listed model's free flag and window come from
// the harness's data, not from its name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { fakeStore, render, click, until } from './support/pages-kit.ts';
import { mockSource } from './support/stubs.ts';
import { mock } from 'node:test';
import { useFakeNative } from './support/ports/native.ts';

const store = fakeStore<any>({ basicHarnesses: [] });
mockSource('src/store/core.ts', { useStore: store.useStore });
const ctl = {
  rows: [] as any[],
  models: [] as any[],
  calls: [] as unknown[][],
  fail: null as string | null,
  signIn: { mode: 'code', instructions: 'Paste the code' } as any,
  hold: null as Promise<void> | null,
  signInHold: null as Promise<void> | null,
  logos: {} as Record<string, string>,
};
const reply = (name: string, ...args: unknown[]) => {
  ctl.calls.push([name, ...args]);
  return ctl.fail ? Promise.reject(new Error(ctl.fail)) : Promise.resolve();
};
const providers = {
  list: async (id: string) => (ctl.calls.push(['list', id]), ctl.fail === 'list' ? Promise.reject(new Error('down')) : ctl.rows),
  logo: async (id: string) => (ctl.calls.push(['logo', id]), ctl.logos[id] ?? null),
  catalog: async (id: string) => (ctl.calls.push(['catalog', id]), ctl.fail === 'catalog' ? Promise.reject(new Error('down')) : ctl.models),
  setKey: (...a: unknown[]) => reply('setKey', ...a),
  disconnect: (...a: unknown[]) => reply('disconnect', ...a),
  signIn: async (...a: unknown[]) => {
    ctl.calls.push(['signIn', ...a]);
    if (ctl.signInHold) await ctl.signInHold;
    return ctl.fail === 'signIn' ? Promise.reject(new Error('no page')) : ctl.signIn;
  },
  finishSignIn: (...a: unknown[]) => (ctl.hold ? ctl.hold : reply('finishSignIn', ...a)),
};
// the harness mark is the picker's own (tests/basicHarnessIcon.test.ts): here, which harness it is for
mock.module('../src/components/harnessPicker/HarnessPicker.tsx', {
  namedExports: { BasicHarnessIcon: ({ id }: any) => h('i', { 'data-icon': id }) },
});
const { ProviderConnect } = await import('../src/components/harness/basic/ProviderConnect.tsx');
const { forgetLogos } = await import('../src/components/harness/basic/ProviderLogo.tsx');

const row = (id: string, name: string, connected: boolean, kinds: ('key' | 'browser')[], over: Record<string, unknown> = {}) => ({
  id,
  name,
  connected,
  methods: kinds.map((kind, index) => ({ index, kind, label: kind })),
  models: 3,
  builtin: false,
  removable: true,
  popular: null,
  via: null,
  last4: null,
  ...over,
});
const free = row('opencode', 'OpenCode Zen', true, ['key'], { models: 8, builtin: true, removable: false });
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = (host: ParentNode, text: string, within = '') =>
  [...host.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent === text)!;
const submit = (form: HTMLFormElement) =>
  act(async () => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
const dialog = () => document.querySelector('.dialog') as HTMLElement;
const dbutton = (text: string, within = '') => button(dialog(), text, within);
const open = async (host: HTMLElement) => {
  await click(host.querySelector('.acct-add'));
  await until('the dialog', () => !!document.querySelector('.dialog'));
};
const mount = () => (
  store.setState({ basicHarnesses: [{ id: 'opencode', providerConnect: true }] }),
  render(h(ProviderConnect, { harness: 'opencode', label: 'opencode' }))
);

test('the Account section lists the free provider and each connected one as account rows, with Add provider last; nothing else', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.rows = [
    row('anthropic', 'Anthropic', true, ['key'], { via: 'key', last4: 'a91f', models: 20 }),
    row('github-copilot', 'GitHub Copilot', true, ['browser'], { via: 'browser', models: 34 }),
    row('zed', 'Zed', true, ['key'], { via: 'key', models: 1 }),
    row('openai', 'OpenAI', false, ['browser', 'key']),
    { ...free, models: 11 },
  ];
  const v = await mount();
  await until('the rows', () => v.host.querySelectorAll('[data-provider]').length === 4);
  assert.equal(v.host.querySelector('h2')!.textContent, 'Account');
  const text = (id: string) => [
    id,
    v.host.querySelector(`[data-provider=${id}] .acct-card-name`)!.textContent,
    v.host.querySelector(`[data-provider=${id}] .acct-card-sub`)!.textContent,
  ];
  assert.deepEqual(text('opencode'), ['opencode', 'opencode Free', '11 models']);
  assert.deepEqual(text('anthropic'), ['anthropic', 'Anthropic', 'API key ····a91f · 20 models']);
  assert.deepEqual(
    text('github-copilot'),
    ['github-copilot', 'GitHub Copilot', '34 models'],
    'a browser sign-in: its name, no account line',
  );
  assert.deepEqual(text('zed'), ['zed', 'Zed', 'API key · 1 model'], 'a key with no end to show says only that it is a key');
  assert.equal(
    v.host.querySelector('[data-provider=opencode] [data-icon]')!.getAttribute('data-icon'),
    'opencode',
    'the free row wears the harness mark',
  );
  assert.equal(v.host.querySelector('[data-provider=anthropic] .provider-avatar .provider-monogram')!.textContent, 'A');
  assert.equal(v.host.querySelector('[data-provider=openai]'), null, 'a provider not connected is not a source');
  assert.ok(button(v.host, 'Remove', '[data-provider=anthropic]'));
  assert.equal(button(v.host, 'Remove', '[data-provider=opencode]'), undefined, 'its own free provider is not removed');
  // the rows are static: no chevron, no expansion, no model names
  assert.equal(v.host.querySelector('.provider-chevron, .provider-models'), null);
  await click(v.host.querySelector('[data-provider=opencode]'));
  assert.equal(v.host.querySelector('.provider-models'), null);
  // Add provider is the last row of the section, as Claude Code's add row is, not a header button
  const card = v.host.querySelector('.settings-card')!;
  assert.equal(card.lastElementChild!.className, 'acct-add');
  assert.equal(v.host.querySelector('.settings-group-head button'), null);
  await v.unmount();
});

test('Remove disconnects and reads the providers and models again; a refusal says why', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.rows = [row('anthropic', 'Anthropic', true, ['key']), free];
  const v = await mount();
  await until('the row', () => !!v.host.querySelector('[data-provider=anthropic]'));
  ctl.fail = 'Disconnect this provider from the terminal';
  await click(button(v.host, 'Remove'));
  await until('the alert', () => !!v.host.querySelector('[role=alert]'));
  assert.match(v.host.querySelector('[role=alert]')!.textContent!, /terminal/);
  ctl.fail = null;
  ctl.rows = [free];
  await click(button(v.host, 'Remove'));
  await until('gone', () => !v.host.querySelector('[data-provider=anthropic]'));
  assert.deepEqual(
    ctl.calls.filter((c) => c[0] === 'disconnect'),
    [
      ['disconnect', 'opencode', 'anthropic'],
      ['disconnect', 'opencode', 'anthropic'],
    ],
  );
  assert.equal(v.host.querySelector('[role=alert]'), null);
  assert.ok(ctl.calls.some((c) => c[0] === 'catalog'));
  await v.unmount();
});

test('a failed listing says so; a harness listing nothing shows only Add provider', async (t) => {
  useFakeNative(t, { providers });
  ctl.fail = 'list';
  const bad = await mount();
  await until('the alert', () => !!bad.host.querySelector('[role=alert]'));
  assert.equal(bad.host.querySelectorAll('[data-provider]').length, 0);
  assert.equal(bad.host.querySelector('.acct-add')!.textContent!.trim(), 'Add provider');
  await bad.unmount();
  ctl.fail = null;
});

test('the dialog lists every provider but the free one, alphabetical, each with one Connect, and Search narrows them', async (t) => {
  useFakeNative(t, { providers });
  ctl.fail = null;
  ctl.rows = [
    row('anthropic', 'Anthropic', false, ['key']),
    row('openai', 'OpenAI', false, ['browser', 'browser', 'key']),
    row('openrouter', 'OpenRouter', false, ['key']),
    row('google', 'Google', true, ['key']),
    free,
  ];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  assert.equal(dialog().querySelector('.dialog-head span')!.textContent, 'Add provider');
  const items = () => [...dialog().querySelectorAll('[data-provider]')].map((e) => e.getAttribute('data-provider'));
  assert.deepEqual(items(), ['anthropic', 'openai', 'openrouter'], 'a connected provider is not offered again');
  for (const i of dialog().querySelectorAll('.provider-item'))
    assert.deepEqual(
      [...i.querySelectorAll('button')].map((b) => b.textContent),
      ['Connect'],
      'one button, however many ways in',
    );
  const search = dialog().querySelector<HTMLInputElement>('input[aria-label=Search]')!;
  assert.equal(search.placeholder, 'Search');
  await type(search, 'open');
  assert.deepEqual(items(), ['openai', 'openrouter']);
  await type(search, 'ROUTER');
  assert.deepEqual(items(), ['openrouter']);
  await type(search, '');
  assert.equal(items().length, 3);
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  assert.equal(document.querySelector('.dialog'), null);
  await v.unmount();
});

test('the dialog leads with the popular providers, a thin divider after them, the rest alphabetical; searching is one flat list', async (t) => {
  useFakeNative(t, { providers });
  ctl.fail = null;
  ctl.rows = [
    row('azure', 'Azure', false, ['key']),
    row('anthropic', 'Anthropic', false, ['key'], { popular: 1 }),
    row('cohere', 'Cohere', false, ['key']),
    row('openai', 'OpenAI', false, ['key'], { popular: 0 }),
    row('google', 'Google', true, ['key'], { popular: 2 }),
    free,
  ];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  const ids = () => [...dialog().querySelectorAll('.provider-item')].map((e) => e.getAttribute('data-provider'));
  assert.deepEqual(ids(), ['openai', 'anthropic', 'azure', 'cohere']);
  assert.deepEqual(
    [...dialog().querySelectorAll('.after-popular')].map((e) => e.getAttribute('data-provider')),
    ['azure'],
    'the divider falls after the popular ones, with no group header',
  );
  await type(dialog().querySelector<HTMLInputElement>('input[aria-label=Search]')!, 'a');
  assert.deepEqual(ids(), ['azure', 'anthropic', 'openai'], 'matches only, as the server lists them');
  assert.equal(dialog().querySelector('.after-popular'), null, 'no divider while searching');
  await v.unmount();
});

test('a key-only provider opens its key field in its row; Connect sends it, the dialog closes and the sources are read again', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.rows = [row('anthropic', 'Anthropic', false, ['key']), row('zed', 'Zed', false, ['key']), free];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  await click(dbutton('Connect', '[data-provider=anthropic]'));
  const input = dialog().querySelector<HTMLInputElement>('[data-provider=anthropic] input')!;
  assert.equal(input.type, 'password', 'a key is never shown');
  assert.equal(dialog().querySelector('[data-provider=zed] input'), null, 'only its own row opens');
  assert.equal(dialog().querySelector('.provider-item-link'), null, 'no key link on a key-only provider');
  assert.equal(dbutton('Connect', '[data-provider=anthropic] form').disabled, true);
  await submit(dialog().querySelector('form')!);
  assert.equal(ctl.calls.filter((c) => c[0] === 'setKey').length, 0, 'an empty field sends nothing');
  await type(input, ' sk-test ');
  const asked = ctl.calls.filter((c) => c[0] === 'catalog').length;
  ctl.rows = [row('anthropic', 'Anthropic', true, ['key']), free];
  await submit(dialog().querySelector('form')!);
  await until('closed', () => !document.querySelector('.dialog'));
  assert.deepEqual(
    ctl.calls.filter((c) => c[0] === 'setKey'),
    [['setKey', 'opencode', 'anthropic', ' sk-test ']],
  );
  await until('listed', () => !!v.host.querySelector('[data-provider=anthropic]'));
  await until('the models again', () => ctl.calls.filter((c) => c[0] === 'catalog').length > asked);
  await v.unmount();
});

test('a rejected key says why in its row and stays open; Cancel closes the field', async (t) => {
  useFakeNative(t, { providers });
  ctl.fail = null;
  ctl.rows = [row('zed', 'Zed', false, ['key']), free];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  await click(dbutton('Connect'));
  await type(dialog().querySelector('input[type=password]')!, 'bad');
  ctl.fail = 'opencode did not accept the key (400)';
  await submit(dialog().querySelector('form')!);
  await until('the alert', () => !!dialog().querySelector('[data-provider=zed] [role=alert]'));
  assert.match(dialog().textContent!, /did not accept the key/);
  assert.ok(dialog().querySelector('input[type=password]'));
  ctl.fail = null;
  await click(dbutton('Cancel'));
  assert.equal(dialog().querySelector('form'), null);
  assert.equal(dialog().querySelector('[role=alert]'), null);
  await click(dialog().querySelector('.dialog-head button'));
  assert.equal(document.querySelector('.dialog'), null);
  await v.unmount();
});

test('a provider with two sign-ins and a key starts the browser one directly; a code is pasted back; the key is one link away', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.signIn = { mode: 'code', instructions: 'Paste the code' };
  const two = {
    ...row('openai', 'OpenAI', false, []),
    methods: [
      { index: 0, kind: 'browser', label: 'ChatGPT Pro/Plus (headless)' },
      { index: 1, kind: 'browser', label: 'ChatGPT Pro/Plus (browser)' },
      { index: 2, kind: 'key', label: 'Manually enter API Key' },
    ],
  };
  ctl.rows = [two, free];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  await click(dbutton('Connect'));
  await until('the code field', () => !!dialog().querySelector('.provider-item input'));
  assert.deepEqual(
    ctl.calls.find((c) => c[0] === 'signIn'),
    ['signIn', 'opencode', 'openai', 1],
  );
  const input = dialog().querySelector<HTMLInputElement>('.provider-item input')!;
  assert.equal(input.type, 'text');
  assert.equal(input.placeholder, 'Paste the code');
  assert.equal(dialog().querySelectorAll('.provider-item-link').length, 1, 'one key link');
  await type(input, ' abc ');
  ctl.rows = [{ ...two, connected: true }, free];
  await submit(dialog().querySelector('form')!);
  await until('closed', () => !document.querySelector('.dialog'));
  assert.deepEqual(
    ctl.calls.find((c) => c[0] === 'finishSignIn'),
    ['finishSignIn', 'opencode', 'openai', 1, 'abc'],
  );

  // the key link switches this row to a key
  ctl.calls = [];
  ctl.rows = [two, free];
  await v.unmount();
  const second = await mount();
  await until('the rows again', () => !!second.host.querySelector('[data-provider=opencode]'));
  await open(second.host);
  await click(dbutton('Connect'));
  await until('the code field', () => !!dialog().querySelector('.provider-item input[type=text]'));
  await click(dialog().querySelector('.provider-item-link'));
  assert.equal(dialog().querySelector<HTMLInputElement>('.provider-item input')!.type, 'password');
  assert.equal(dialog().querySelector('.provider-item-link'), null, 'the link is gone once a key is asked for');
  await type(dialog().querySelector('.provider-item input')!, 'sk-x');
  await submit(dialog().querySelector('form')!);
  await until('closed', () => !document.querySelector('.dialog'));
  assert.deepEqual(
    ctl.calls.find((c) => c[0] === 'setKey'),
    ['setKey', 'opencode', 'openai', 'sk-x'],
  );
  await second.unmount();
});

test('a sign-in the browser finishes waits with a note, then closes; one left behind closes nothing', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.signIn = { mode: 'auto', instructions: null };
  const dev = { ...row('gh', 'GitHub Copilot', false, []), methods: [{ index: 3, kind: 'browser', label: 'device code' }] };
  ctl.rows = [dev, free];
  let release: () => void = () => {};
  ctl.hold = new Promise<void>((r) => (release = r));
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  await click(dbutton('Connect'));
  await until('the status', () => dialog().querySelector('[role=status]')?.textContent === 'Finish in your browser…');
  assert.deepEqual(
    ctl.calls.find((c) => c[0] === 'signIn'),
    ['signIn', 'opencode', 'gh', 3],
    'with nothing but a device sign-in, that one starts',
  );
  assert.equal(dialog().querySelector('.provider-item-link'), null, 'no key to switch to');
  release();
  await until('closed', () => !document.querySelector('.dialog'));
  ctl.hold = null;

  ctl.signIn = { mode: 'auto', instructions: 'Enter ABCD' };
  let late: () => void = () => {};
  ctl.hold = new Promise<void>((r) => (late = r));
  await open(v.host);
  await click(dbutton('Connect'));
  await until('the note', () => dialog().querySelector('[role=status]')?.textContent === 'Enter ABCD');
  await click(dbutton('Cancel'));
  late();
  await act(async () => void (await Promise.resolve()));
  assert.ok(document.querySelector('.dialog'), 'a sign-in left behind does not close the dialog');
  ctl.hold = null;
  await v.unmount();
});

test('a sign-in that cannot start says so; a code the server refuses stays open for another try', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.signIn = { mode: 'code', instructions: null };
  ctl.rows = [row('openai', 'OpenAI', false, ['browser']), free];
  ctl.fail = 'signIn';
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  await click(dbutton('Connect'));
  await until('the alert', () => !!dialog().querySelector('[role=alert]'));
  assert.match(dialog().querySelector('[role=alert]')!.textContent!, /No page/i);
  assert.equal(dialog().querySelector('form'), null);
  ctl.fail = null;
  await click(dbutton('Connect'));
  await until('the field', () => !!dialog().querySelector('.provider-item input'));
  assert.equal(dialog().querySelector<HTMLInputElement>('.provider-item input')!.placeholder, 'Code');
  await type(dialog().querySelector('.provider-item input')!, 'zzz');
  ctl.fail = 'The sign-in did not finish (400)';
  await submit(dialog().querySelector('form')!);
  await until('the alert', () => !!dialog().querySelector('[role=alert]'));
  assert.ok(dialog().querySelector('.provider-item input'), 'the field stays for another try');
  ctl.fail = null;
  await v.unmount();
});

test('opening a row moves no other: the list keeps its rows and the open one gains its field inside it', async (t) => {
  useFakeNative(t, { providers });
  ctl.fail = null;
  ctl.rows = [row('a', 'A', false, ['key']), row('b', 'B', false, ['key']), free];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  const names = () => [...dialog().querySelectorAll('.provider-item')].map((e) => e.getAttribute('data-provider'));
  const before = names();
  await click(dbutton('Connect', '[data-provider=a]'));
  assert.deepEqual(names(), before);
  assert.ok(dialog().querySelector('[data-provider=a] .provider-item-row + form'), 'the field sits inside its own row');
  assert.deepEqual(
    [...dialog().querySelectorAll('[data-provider=a] .provider-item-row button')].map((b) => b.textContent),
    ['Cancel'],
    'the row keeps one button in the same place',
  );
  await v.unmount();
});

test('a logo the main process has shows beside the name, on the page and in the dialog; without one, a monogram', async (t) => {
  useFakeNative(t, { providers });
  forgetLogos();
  ctl.calls = [];
  ctl.fail = null;
  ctl.logos = { anthropic: 'data:image/svg+xml;base64,AAAA' };
  ctl.rows = [row('anthropic', 'Anthropic', true, ['key']), row('zed', 'Zed', false, ['key']), free];
  const v = await mount();
  await until(
    'the logo',
    () => v.host.querySelector('[data-provider=anthropic] img.provider-logo')?.getAttribute('src') === ctl.logos.anthropic,
  );
  assert.equal(v.host.querySelector<HTMLElement>('[data-provider=anthropic] img')!.style.width, '20px');
  await open(v.host);
  assert.equal(dialog().querySelector('[data-provider=zed] .provider-monogram')!.textContent, 'Z');
  assert.equal(ctl.calls.filter((c) => c[0] === 'logo' && c[1] === 'anthropic').length, 1, 'asked once, then kept');
  // a logo that cannot be had is a monogram too
  ctl.logos = {};
  await v.unmount();
  forgetLogos();
  const again = await mount();
  await until('the monogram', () => !!again.host.querySelector('[data-provider=anthropic] .provider-monogram'));
  await again.unmount();
});

test('a sign-in that answers after the user moved on is dropped, whether it started or failed', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.signIn = { mode: 'code', instructions: null };
  ctl.rows = [row('a', 'A', false, ['browser']), row('b', 'B', false, ['key']), free];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=opencode]'));
  await open(v.host);
  let release: () => void = () => {};
  ctl.signInHold = new Promise<void>((r) => (release = r));
  await click(dbutton('Connect', '[data-provider=a]'));
  await click(dbutton('Connect', '[data-provider=b]'));
  release();
  await act(async () => void (await Promise.resolve()));
  assert.equal(dialog().querySelector('[data-provider=a] form'), null, 'its late code field never opens');
  assert.ok(dialog().querySelector('[data-provider=b] form'));
  // and one that fails late says nothing
  ctl.fail = 'signIn';
  ctl.signInHold = new Promise<void>((r) => (release = r));
  await click(dbutton('Cancel'));
  await click(dbutton('Connect', '[data-provider=a]'));
  await click(dbutton('Connect', '[data-provider=b]'));
  release();
  await act(async () => void (await Promise.resolve()));
  assert.equal(dialog().querySelector('[role=alert]'), null);
  ctl.fail = null;
  ctl.signInHold = null;
  await v.unmount();
});

test('a provider with no way listed still takes a key; model counts read singular, and its own provider with no models stays out', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.rows = [
    row('lone', 'Lone', true, ['key'], { models: 1 }),
    row('bare', 'Bare', false, []),
    row('opencode', 'OpenCode Zen', false, ['key'], { models: 0, builtin: true, removable: false }),
  ];
  const v = await mount();
  await until('the rows', () => !!v.host.querySelector('[data-provider=lone]'));
  assert.match(v.host.querySelector('[data-provider=lone]')!.textContent!, /1 model$|1 model[^s]/);
  assert.equal(v.host.querySelector('[data-provider=opencode]'), null);
  await open(v.host);
  await click(dbutton('Connect', '[data-provider=bare]'));
  assert.equal(dialog().querySelector<HTMLInputElement>('[data-provider=bare] input')!.type, 'password');
  await v.unmount();
  // connected with no model listed yet, it is still its own source
  ctl.rows = [row('opencode', 'OpenCode Zen', true, ['key'], { models: 0, builtin: true, removable: false })];
  const own = await mount();
  await until('listed', () => !!own.host.querySelector('[data-provider=opencode]'));
  await own.unmount();
});
