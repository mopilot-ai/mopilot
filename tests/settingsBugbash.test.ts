// Settings bug bash (2026-12-26): search hits that landed nowhere, fields with no way to submit them, deletes that did
// not ask, and lists that said "none" while they were still being read or after the read failed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  ctl,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  buttons,
  row,
  setValue,
  key,
  blur,
  flush,
  lastPrefs,
} from './support/settings-harness.ts';
import { window } from './support/dom.ts';

await setup();
const { createElement: h, act } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');
const { KEYWORDS } = await import('../src/lib/settingsSearch.ts');
const { landingFor } = await import('../src/lib/settingsLanding.ts');
const { searchHit } = await import('../src/lib/searchHit.ts');
const { focusSettingRow } = await import('../src/lib/settingsFocus.ts');

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
  responses['browserUse.state'] = { file: 'browser/config.toml', error: 'missing' };
  responses['availability.chromeLinks'] = [];
  responses['availability.onChromeLinksChanged'] = () => () => {};
  // the harness records the bare confirm(); the page asks through window.confirm in places
  (window as any).confirm = (globalThis as any).confirm;
});

const section = async (s: string, route: Record<string, unknown> = {}) => {
  useStore.setState({ route: { name: 'settings', section: s, ...route } as any });
  const v = await render(h(Settings, { section: s }));
  await flush();
  return v;
};
const input = (host: Element, label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
const escape = (el: Element) => key(el, { key: 'Escape' });
const enter = (el: Element) => key(el, { key: 'Enter' });
const asked = () => calls.filter((c) => c[0] === 'confirm').length;

test('a search word lands on the row or group that holds its setting, not on a title nobody draws', () => {
  assert.deepEqual(landingFor('appearance', 'Dark mode'), ['Mode']);
  assert.deepEqual(landingFor('computer-history', 'Allowed apps'), ['group:Apps', 'Record activity']);
  assert.deepEqual(landingFor('about', 'CLI path'), ['group:Harnesses']);
  assert.deepEqual(landingFor('about', 'Update channel'), ['Update channel', 'Update automatically']);
  assert.deepEqual(landingFor('general', 'Show reasoning'), ['Show reasoning']);
  assert.deepEqual(landingFor('nowhere', 'x'), ['x']);
  // a row drawn only after a choice falls back to the row that reveals it
  assert.deepEqual(landingFor('voice', 'Delete all recordings'), ['Delete all recordings', 'Recent recordings']);
  assert.deepEqual(landingFor('general', 'Where new chats start'), ['Where new chats start', 'Start new chats with']);
  assert.deepEqual(landingFor('git', 'Clean up worktrees'), ['Automatic cleanup']);
  for (const word of ['Cost', 'Spend', 'Price', 'Set price', 'Model price'])
    assert.deepEqual(landingFor('accounts', word), ['Estimated cost']);
  // words Settings has no control for are not promised
  for (const word of ['Commits', 'Pull requests', 'Diffs']) assert.equal(KEYWORDS.git.includes(word), false, word);
});

test('a hit is found by a row title, else a group title; group: skips the row of the same name', () => {
  const marked: string[] = [];
  const node = (title: string, kind: string) => ({
    textContent: title,
    closest: () => ({
      scrollIntoView: () => marked.push(`${kind}:${title}`),
      classList: { add() {}, remove() {} },
      closest: () => null,
    }),
  });
  const scope = {
    querySelectorAll: (s: string) =>
      s === '.settings-row-title' ? [node('Apps', 'row')] : [node('Apps', 'group'), node('Sites', 'group')],
  };
  const env = { frame: () => 0, cancelFrame() {}, later: () => 0, cancelLater() {} };
  for (const target of ['Apps', 'Sites', 'group:Apps']) focusSettingRow(scope, target, env)();
  focusSettingRow(scope, ['Missing', 'Sites'], env)();
  focusSettingRow(scope, ['Missing'], env)();
  assert.deepEqual(marked, ['row:Apps', 'group:Sites', 'group:Apps', 'group:Sites']);
});

test('a hit under Advanced opens it; other hits leave it closed', async () => {
  const closed = await section('appearance', { find: 'Accent color' });
  assert.equal(text(closed.host).includes('Chat font size'), false);
  await closed.unmount();
  const open = await section('appearance', { find: 'Chat width' });
  assert.ok(row(open.host, 'Chat width'));
  await open.unmount();
});

test('the mode thumbs are named, and Reset to default puts code wrapping back too', async () => {
  const { host, unmount } = await section('appearance');
  assert.deepEqual(
    [...host.querySelectorAll('.mode-name')].map((e) => e.textContent),
    ['System', 'Light', 'Dark'],
  );
  assert.equal(host.querySelector('.mode-thumb.system')!.getAttribute('aria-pressed'), 'true');
  useStore.setState({ prefs: { ...useStore.getState().prefs, wrapCode: true } });
  await click(button(host, 'Reset to default'));
  assert.equal(useStore.getState().prefs.wrapCode, false);
  await unmount();
});

test('searches say when nothing matches, and Escape empties them', async () => {
  const shortcuts = await section('shortcuts');
  const q = input(shortcuts.host, 'Search shortcuts');
  await setValue(q, 'zzzz');
  assert.match(text(shortcuts.host), /No shortcuts match/);
  await escape(q);
  assert.equal(q.value, '');
  await shortcuts.unmount();
  const archived = await section('archived');
  const a = input(archived.host, 'Search archived chats');
  assert.match(text(archived.host), /No archived chats$|No archived chats(?! match)/);
  await setValue(a, 'zzzz');
  assert.match(text(archived.host), /No archived chats match/);
  await escape(a);
  assert.equal(a.value, '');
  await archived.unmount();
});

test('worktree fields are saved when done, and a number that would delete more is refused', async () => {
  const { host, unmount } = await section('git');
  const keep = input(host, 'Worktrees to keep');
  const before = calls.length;
  await setValue(keep, '');
  await blur(keep);
  assert.equal(keep.value, '15');
  for (const bad of ['0', '2.5', '-1']) {
    await setValue(keep, bad);
    await enter(keep);
    assert.equal(keep.value, '15', bad);
  }
  assert.equal(
    calls.slice(before).some((c) => c[0] === 'setPrefs'),
    false,
  );
  await setValue(keep, '3');
  await enter(keep);
  assert.deepEqual(lastPrefs(), { autoDeleteLimit: 3 });
  const root = input(host, 'Worktree root');
  await setValue(root, '/tmp/half');
  await escape(root);
  assert.equal(root.value, '');
  await setValue(root, '  /tmp/trees ');
  await blur(root);
  assert.deepEqual(lastPrefs(), { worktreeRoot: '/tmp/trees' });
  await setValue(root, '   ');
  await blur(root);
  assert.deepEqual(lastPrefs(), { worktreeRoot: null });
  await unmount();
});

test('a field removed while typed in still saves; one put back with Escape does not', async () => {
  const typed = await section('git');
  await setValue(input(typed.host, 'Worktree root'), '/tmp/gone');
  await typed.unmount();
  assert.deepEqual(lastPrefs(), { worktreeRoot: '/tmp/gone' });
  const before = calls.length;
  const dropped = await section('git');
  await setValue(input(dropped.host, 'Worktree root'), '/tmp/no');
  await escape(input(dropped.host, 'Worktree root'));
  await dropped.unmount();
  assert.equal(
    calls.slice(before).some((c) => c[0] === 'setPrefs'),
    false,
  );
});

test('the worktree list is not called empty while it is being read', async () => {
  let answer!: (v: unknown) => void;
  responses['git.worktreeList'] = () => new Promise((r) => (answer = r));
  const { host, unmount } = await section('git');
  assert.equal(text(host).includes('No worktrees yet'), false);
  await act(async () => answer([]));
  assert.match(text(host), /No worktrees yet/);
  await unmount();
});

test('Environments says when there is no project, and links no one vendor', async () => {
  const { host, unmount } = await section('git');
  await click(button(host, 'Environments'));
  assert.match(text(host), /No projects yet/);
  assert.equal(host.querySelector('a'), null);
  await unmount();
});

test('unsaved environment edits are still there after leaving the page, until Discard or Save', async () => {
  useStore.setState({ savedProjects: [{ id: 'p', name: 'Proj', roots: [{ path: '/drafts' }] }] as any });
  responses['env.resolve'] = { source: null };
  const open = async () => {
    const v = await section('git');
    await click(button(v.host, 'Environments'));
    await click(row(v.host, 'Proj'));
    await flush();
    return v;
  };
  const name = (host: Element) => row(host, 'Name').querySelector('input')!;
  let v = await open();
  assert.equal(buttons(v.host, 'Discard').length, 0, 'nothing edited, nothing to discard');
  await setValue(name(v.host), 'other');
  await v.unmount();
  v = await open();
  assert.equal(name(v.host).value, 'other');
  assert.equal(button(v.host, 'Save').disabled, false);
  await click(button(v.host, 'Discard'));
  await flush();
  assert.equal(name(v.host).value, 'Proj');
  await setValue(name(v.host), 'kept');
  await click(button(v.host, 'Save'));
  await flush();
  assert.equal(buttons(v.host, 'Discard').length, 0, 'saved: no draft left');
  assert.equal(asked(), 0);
  await v.unmount();
});

test('the same search hit pressed again opens what was closed, and leaves the Environments tab', async () => {
  const about = await section('appearance', { find: 'Line height' });
  const toggle = () => click(button(about.host, 'Advanced'));
  const open = () => [...about.host.querySelectorAll('.settings-row-title')].some((t) => text(t) === 'Line height');
  assert.equal(open(), true);
  await toggle();
  assert.equal(open(), false);
  await act(async () => searchHit());
  assert.equal(open(), true);
  await about.unmount();
  const git = await section('git');
  await click(button(git.host, 'Environments'));
  await act(async () => useStore.setState({ route: { name: 'settings', section: 'git', find: 'Worktrees to keep' } as any }));
  await flush();
  assert.ok(row(git.host, 'Worktrees to keep'));
  await click(button(git.host, 'Environments'));
  await act(async () => searchHit());
  assert.ok(row(git.host, 'Worktrees to keep'));
  await git.unmount();
});

test('deleting the recordings asks first, and the list is not called empty while it loads', async () => {
  let answer!: (v: unknown) => void;
  responses['recordings.list'] = () => new Promise((r) => (answer = r));
  const { host, unmount } = await section('voice');
  await click(row(host, 'Recent recordings'));
  assert.equal(text(host).includes('No recordings yet'), false);
  await act(async () => answer([{ id: 'r', text: 'hi', at: 0 }]));
  ctl.confirm = false;
  await click(button(row(host, 'Delete all recordings'), 'Delete'));
  assert.equal(
    calls.some((c) => c[0] === 'recordings.clear'),
    false,
  );
  ctl.confirm = true;
  await click(button(row(host, 'Delete all recordings'), 'Delete'));
  assert.equal(
    calls.some((c) => c[0] === 'recordings.clear'),
    true,
  );
  await unmount();
});

test('the voice hotkey sits with dictation, not in Codex’s group', async () => {
  const { host, unmount } = await section('voice');
  const groupOf = (title: string) => row(host, title).closest('.settings-group')!.querySelector('.settings-group-title')!.textContent;
  assert.equal(groupOf('Voice input hotkey'), 'General');
  await unmount();
});

test('Escape leaves a vocabulary edit without saving it', async () => {
  useStore.setState({ prefs: { ...useStore.getState().prefs, dictationVocabulary: [{ term: 'Zed', heard: [] }] } as any });
  const { host, unmount } = await section('voice');
  await click(host.querySelector('[aria-label="Edit Zed"]')!);
  const word = input(host, 'Word');
  await setValue(word, 'Other');
  const before = calls.length;
  await escape(word);
  assert.equal(host.querySelector('[aria-label="Word"]'), null);
  assert.equal(
    calls.slice(before).some((c) => c[0] === 'setPrefs'),
    false,
  );
  await unmount();
});

test('Your Chrome: Enter saves a typed token and profile, Escape drops them, a failed test says why', async () => {
  useStore.setState({ prefs: { ...useStore.getState().prefs, browserChannel: 'chrome' } as any });
  let state: (v: unknown) => void = () => {};
  responses['browser.chromeState'] = () => new Promise((r) => (state = r));
  const { host, unmount } = await section('browser');
  assert.equal(button(host, 'Get the extension').disabled, true);
  await act(async () => state({ hasToken: false, extensionUrl: 'u', active: 'chrome' }));
  assert.equal(button(host, 'Get the extension').disabled, false);
  const token = input(host, 'Connection token');
  await enter(token);
  assert.equal(
    calls.some((c) => c[0] === 'browser.setChromeToken'),
    false,
    'an empty field never removes a token',
  );
  await setValue(token, 'abc');
  await escape(token);
  assert.equal(token.value, '');
  responses['browser.setChromeToken'] = true;
  await setValue(token, 'abc');
  await enter(token);
  await flush();
  assert.equal(
    calls.some((c) => c[0] === 'browser.setChromeToken' && c[1] === 'abc'),
    true,
  );
  await act(async () => state({ hasToken: true, extensionUrl: 'u', active: 'chrome' }));
  const profile = input(host, 'Chrome profile');
  await setValue(profile, 'Profile 9');
  await escape(profile);
  assert.equal(profile.value, '');
  await setValue(profile, 'Profile 1');
  profile.focus();
  await enter(profile);
  await flush();
  assert.equal(
    calls.some((c) => c[0] === 'browser.configure' && c[1].profileDir === 'Profile 1'),
    true,
  );
  responses['browser.testChrome'] = () => Promise.reject(new Error('no Chrome'));
  await click(button(host, 'Test connection'));
  await flush();
  assert.match(text(row(host, 'Connection')), /no Chrome/);
  assert.equal(button(host, 'Test connection').disabled, false);
  await unmount();
});

test('site permissions that cannot be read are not called none, and Retry reads them again', async () => {
  responses['browser.webPermissions'] = () => Promise.reject(new Error('unreadable'));
  const { host, unmount } = await section('browser');
  assert.match(text(host), /Couldn't read site permissions/);
  assert.equal(text(host).includes('No sites'), false);
  responses['browser.webPermissions'] = [];
  await click(button(row(host, "Couldn't read site permissions"), 'Retry'));
  await flush();
  assert.ok(row(host, 'No sites'));
  await unmount();
});

test('renaming a routine: Enter saves, Escape leaves, an empty name saves nothing', async () => {
  responses['routines.list'] = { ok: true, routines: [{ id: 'r', rev: 1, name: 'Old', description: '', steps: [], runs: 0 }] };
  responses['routines.onChanged'] = () => () => {};
  responses['routines.edit'] = { ok: true };
  const { host, unmount } = await section('browser');
  await click(button(host, 'Rename'));
  await escape(input(host, 'Name'));
  assert.equal(host.querySelector('[aria-label="Name"]'), null);
  await click(button(host, 'Rename'));
  await setValue(input(host, 'Name'), ' ');
  await enter(input(host, 'What it does'));
  assert.equal(
    calls.some((c) => c[0] === 'routines.edit'),
    false,
  );
  await setValue(input(host, 'Name'), 'New');
  await enter(input(host, 'Name'));
  await flush();
  assert.equal(
    calls.some((c) => c[0] === 'routines.edit'),
    true,
  );
  await unmount();
});

test('Computer access: Reset asks first', async () => {
  responses['computerAccess.state'] = {
    host: { available: true, enabled: false, lan: false, devices: [], active: [], problem: 'Bad file' },
    computers: [],
  };
  responses['computerAccess.log'] = [];
  const { host, unmount } = await section('computer-access');
  ctl.confirm = false;
  await click(button(host, 'Reset'));
  assert.equal(
    calls.some((c) => c[0] === 'computerAccess.reset'),
    false,
  );
  ctl.confirm = true;
  await click(button(host, 'Reset'));
  assert.equal(
    calls.some((c) => c[0] === 'computerAccess.reset'),
    true,
  );
  await unmount();
});

test('a pairing code is sent once: Enter or Connect, and a second press while it is read does nothing', async () => {
  responses['computerAccess.state'] = {
    host: { available: true, enabled: false, lan: false, devices: [], active: [] },
    computers: [],
  };
  responses['computerAccess.log'] = [];
  let answer!: (v: unknown) => void;
  responses['computerAccess.pair'] = () => new Promise((r) => (answer = r));
  const { host, unmount } = await section('computer-access');
  const code = input(host, 'Pairing code from the other computer');
  await enter(code);
  await setValue(code, 'mopilot-access:1:abc');
  await enter(code);
  await click(button(host, 'Connect'));
  assert.equal(calls.filter((c) => c[0] === 'computerAccess.pair').length, 1);
  await act(async () => answer({ code: '123456' }));
  assert.match(text(host), /123456/);
  await unmount();
});

test('the request log opens for a search hit on it', async () => {
  responses['ledger.recent'] = [];
  const { host, unmount } = await section('about', { find: 'Request log' });
  assert.ok(host.querySelector('[data-testid="request-log"]'));
  await unmount();
});
