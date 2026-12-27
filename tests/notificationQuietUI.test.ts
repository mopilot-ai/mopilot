// The mute menu items and Settings → General's notification rows: muted list, sounds and "Prevent sleep". Main is the settings harness's fake native.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  text,
  flush,
  toggle,
  pick,
} from './support/settings-harness.ts';

await setup();
const { createElement: h, act } = await import('react');
await import('../src/lib/native/alwaysOn.ts');
await import('../src/lib/native/notifySound.ts');
const { NotificationMutes } = await import('../src/components/pages/settings/NotificationMutes.tsx');
const { NotificationSounds } = await import('../src/components/pages/settings/NotificationSounds.tsx');
const { KeepAwakeRow } = await import('../src/components/pages/settings/KeepAwakeRow.tsx');
const { ChatMuteItem, ProjectMuteItem, MachineMuteItem, mutedProjectOf } = await import('../src/components/sidebar/MuteMenuItem.tsx');

const of = (name: string) => calls.filter((c) => c[0] === name).map((c) => c.slice(1));
const muted = () => useStore.getState().prefs.notifyMuted;
const press = async (el: Element | null | undefined) => {
  assert.ok(el, 'the control is there');
  await act(async () => void (el as HTMLElement).click());
  await flush();
};
const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('button, .menu-item')].find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
  responses['notifySound.system'] = Promise.resolve(['Basso', 'Ping']);
  responses['notifySound.play'] = Promise.resolve();
  responses['notifySound.pick'] = Promise.resolve(true);
  responses['alwaysOn.get'] = Promise.resolve({ prefs: { awake: 'phone' } });
  responses['alwaysOn.set'] = (patch: any) => Promise.resolve({ prefs: patch });
  responses['alwaysOn.onChanged'] = () => () => {};
  responses['host.access'] = () => Promise.resolve(true);
  responses['host.onAccess'] = () => () => {};
  responses['host.onMachines'] = () => () => {};
  responses['host.machines'] = () => Promise.resolve({ machines: [], resolved: true });
});

const group = { id: 'p1', name: 'App', path: '/code/app' };
const remote = { id: null, name: 'Far', path: '/srv/app', machine: { id: 'ssh:box', name: 'Box' }, machineFolders: new Set(['/srv/app']) };

test('each menu item mutes and unmutes its own thing', async () => {
  useStore.setState({ threads: { a: { id: 'a', name: 'Chat A', preview: '' } as any }, chatInitialTitles: {} });
  const v = await render(
    h(
      'div',
      null,
      h(ChatMuteItem, { chatId: 'a' }),
      h(ProjectMuteItem, { group, icon: true }),
      h(MachineMuteItem, { machineId: 'ssh:box', name: 'Box', icon: true }),
    ),
  );
  const items = () => [...v.host.querySelectorAll('.menu-item')];
  for (const i of [0, 1, 2]) await press(items()[i]);
  assert.deepEqual(Object.keys(muted()!.chats!), ['a']);
  assert.equal(muted()!.projects![0].name, 'App');
  assert.deepEqual(muted()!.machines, { 'ssh:box': 'Box' });
  assert.deepEqual(
    items().map((i) => i.textContent),
    Array(3).fill('Unmute notifications'),
  );
  for (const i of [0, 1, 2]) await press(items()[i]);
  assert.deepEqual(muted(), { chats: {}, projects: [], machines: {} });
  await v.unmount();
  const plain = await render(h('div', null, h(ProjectMuteItem, { group }), h(MachineMuteItem, { machineId: 'x', name: 'X' })));
  assert.match(text(plain.host), /Mute notifications/);
  await plain.unmount();
});

test('a project is kept by its saved ids and full folders, with its machine', () => {
  assert.deepEqual(mutedProjectOf(group), { name: 'App', ids: ['p1'], folders: ['\n/code/app'] });
  assert.deepEqual(mutedProjectOf(remote), { name: 'Far', ids: [], folders: ['ssh:box\n/srv/app'] });
  assert.deepEqual(mutedProjectOf({ ...group, projectIds: ['p1', 'p2'], path: '' }), { name: 'App', ids: ['p1', 'p2'], folders: [] });
});

test('Settings lists what is muted, each with Unmute, and nothing when nothing is', async () => {
  const v = await render(h(NotificationMutes));
  assert.doesNotMatch(text(v.host), /Unmute/);
  await toggle(v.host, 'Also mute approvals and questions');
  assert.equal(muted()!.asks, true);
  await act(async () =>
    useStore.setState((s) => ({
      prefs: {
        ...s.prefs,
        notifyMuted: { chats: { a: 'Chat A' }, projects: [mutedProjectOf(group)], machines: { 'ssh:box': 'Box' } },
      },
    })),
  );
  for (const name of ['Chat A', 'App', 'Box']) await press(button(v.host, `Unmute ${name}`));
  assert.deepEqual(muted(), { chats: {}, projects: [], machines: {} });
  await v.unmount();
});

test('each kind has a sound with a play button; a file is picked through main', async () => {
  useStore.setState((s) => ({
    prefs: { ...s.prefs, notifySounds: { failed: { file: 'f.wav', name: 'thud.wav' }, needs: 'system:Ping' } },
  }));
  const v = await render(h(NotificationSounds));
  await flush();
  assert.match(text(v.host), /Ping[\s\S]*Default[\s\S]*thud\.wav/);
  await press(button(v.host, 'Play the “Needs you” sound'));
  await press(button(v.host, 'Play the “Finished” sound'));
  assert.deepEqual(of('notifySound.play'), [['system:Ping'], ['default']]);
  const rows = ['“Needs you” sound', '“Finished” sound', '“Failed” sound'];
  const choose = async (row: string, label: string) => {
    // a page of its own for each choice, so only this row's menu is open
    const page = await render(h(NotificationSounds));
    await flush();
    await pick(page.host, label, rows.indexOf(row));
    await page.unmount();
    await flush();
  };
  await choose('“Finished” sound', 'None');
  assert.equal(useStore.getState().prefs.notifySounds!.done, 'none');
  await choose('“Finished” sound', 'Default');
  assert.equal(useStore.getState().prefs.notifySounds!.done, undefined);
  await choose('“Finished” sound', 'Basso');
  assert.equal(useStore.getState().prefs.notifySounds!.done, 'system:Basso');
  await choose('“Failed” sound', 'thud.wav');
  await choose('“Failed” sound', 'Choose file…');
  assert.deepEqual(of('notifySound.pick'), [['failed']]);
  responses['notifySound.play'] = () => Promise.reject(new Error('no'));
  responses['notifySound.pick'] = () => Promise.reject(new Error('too big'));
  await press(button(v.host, 'Play the “Failed” sound'));
  await choose('“Failed” sound', 'Choose file…');
  await v.unmount();
});

test('with no system sounds to list, default, none and a file remain', async () => {
  responses['notifySound.system'] = () => Promise.resolve(undefined);
  const v = await render(h(NotificationSounds));
  await flush();
  assert.match(text(v.host), /Default/);
  await v.unmount();
});

test('Prevent sleep shows main’s choice and writes through it', async () => {
  let heard: ((s: any) => void) | null = null;
  responses['alwaysOn.onChanged'] = (cb: any) => ((heard = cb), () => {});
  const v = await render(h(KeepAwakeRow));
  await flush();
  assert.match(text(v.host), /Prevent sleep[\s\S]*With a paired phone/);
  await press(v.host.querySelector('[aria-label="Prevent sleep"]'));
  await press(button(document.body, 'Always'));
  assert.deepEqual(of('alwaysOn.set'), [[{ awake: 'always' }]]);
  await act(async () => heard!({ prefs: { awake: 'working' } }));
  assert.match(text(v.host), /While agents work/);
  await v.unmount();
  responses['alwaysOn.get'] = () => Promise.reject(new Error('not ready'));
  const none = await render(h(KeepAwakeRow));
  await flush();
  assert.equal(text(none.host), '');
  await none.unmount();
});

test('Settings calls a muted chat, project and machine what they are called now', async () => {
  useStore.setState((s) => ({
    threads: { a: { id: 'a', title: 'Fix login', preview: '' } as any },
    chatInitialTitles: {},
    savedProjects: [{ id: 'p1', name: 'Renamed', roots: [] } as any],
    prefs: {
      ...s.prefs,
      notifyMuted: { chats: { a: 'New chat', gone: 'Old' }, projects: [mutedProjectOf(group)], machines: { 'ssh:box': 'Box' } },
    },
  }));
  responses['host.machines'] = () =>
    Promise.resolve({ machines: [{ id: 'ssh:box', name: 'Studio', note: '', status: 'online' }], resolved: true });
  const v = await render(h(NotificationMutes));
  await flush();
  for (const name of ['Fix login', 'Old', 'Renamed', 'Studio']) assert.ok(button(v.host, `Unmute ${name}`), text(v.host));
  await v.unmount();
  useStore.setState({ threads: {}, savedProjects: [] });
});
