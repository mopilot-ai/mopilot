// Settings → General → Command line tool (src/components/pages/settings/CommandLineRow.tsx): hidden while cli.enabled is
// off; Install, Reinstall and Remove call main and show where the command is and what it still needs (PATH, Node, a new
// terminal, the endpoint); another program's mopilot keeps Install off; failures are toasts.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  responses,
  resetCtl,
  ctl,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  buttons,
  row,
  flush,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');
const { cliStatusText } = await import('../src/components/pages/settings/CommandLineRow.tsx');
// the bridge's types (src/lib/native/cli.ts) load as the windows load them
await import('../src/lib/native/cli.ts');

const status = (o: any = {}) => ({
  enabled: true,
  listening: true,
  installed: false,
  conflict: false,
  path: '/home/a/.local/bin/mopilot',
  binDir: '/home/a/.local/bin',
  onPath: true,
  node: '/usr/bin/node',
  ...o,
});
const toasts = () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]);
const page = async () => {
  useStore.setState({ route: { name: 'settings' } });
  const v = await render(h(Settings, { section: 'general' }));
  await flush();
  return v;
};

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
});

test('cliStatusText says what the command needs, wherever it is', () => {
  assert.equal(cliStatusText(null), 'Loading…');
  assert.match(cliStatusText(status({ conflict: true })), /Another program's mopilot is at \/home\/a\/\.local\/bin\/mopilot/);
  assert.equal(
    cliStatusText(status({ conflict: true, link: true })),
    "/home/a/.local/bin/mopilot is a link. Remove it to install MoPilot's.",
  );
  assert.equal(cliStatusText(status({ needsKeychain: true })), 'The command line tool needs the system keychain, which is not available.');
  assert.equal(cliStatusText(status()), 'Control chats from a terminal. Each terminal needs your OK first.');
  assert.equal(
    cliStatusText(status({ node: null })),
    'Control chats from a terminal. Each terminal needs your OK first. Needs Node.js 22.',
  );
  assert.equal(
    cliStatusText(status({ other: 'MoPilot Dogfood' })),
    'The mopilot command belongs to MoPilot Dogfood. Remove it there first.',
  );
  assert.equal(cliStatusText(status({ installed: true })), 'Installed at /home/a/.local/bin/mopilot.');
  assert.equal(
    cliStatusText(status({ installed: true, onPath: false, node: null, listening: false })),
    'Installed at /home/a/.local/bin/mopilot. Add /home/a/.local/bin to your PATH. Install Node.js 22 or later: the command runs on it. The command line is not listening right now.',
  );
  assert.equal(
    cliStatusText(status({ installed: true, onPath: false, restartTerminal: true })),
    'Installed at /home/a/.local/bin/mopilot. Open a new terminal to use it.',
  );
});

test('Install, then Remove: main is called, the row shows the new state, and a toast says so', async () => {
  responses['cli.status'] = status({ listening: false });
  responses['cli.install'] = status({ installed: true });
  responses['cli.uninstall'] = status({ listening: false });
  const { host, unmount } = await page();
  try {
    assert.match(text(row(host, 'mopilot command')), /Each terminal needs your OK first/);
    await click(button(host, 'Install command line tool'));
    await flush();
    assert.ok(calls.some((c) => c[0] === 'cli.install'));
    assert.match(text(row(host, 'mopilot command')), /Installed at/);
    assert.deepEqual(toasts(), ['Installed the mopilot command']);
    // the command is as this build writes it: one action, Remove
    assert.equal(buttons(host, 'Reinstall').length, 0);
    assert.equal(buttons(host, 'Install command line tool').length, 0);
    await click(button(host, 'Remove'));
    await flush();
    assert.ok(calls.some((c) => c[0] === 'cli.uninstall'));
    assert.equal(buttons(host, 'Remove').length, 0);
    assert.deepEqual(toasts(), ['Installed the mopilot command', 'Removed the mopilot command']);
  } finally {
    await unmount();
  }
});

test('another program’s mopilot keeps Install off; a failed install or read is a toast', async () => {
  responses['cli.status'] = status({ conflict: true, listening: false });
  let v = await page();
  assert.equal(button(v.host, 'Install command line tool').disabled, true);
  await v.unmount();
  responses['cli.status'] = status();
  responses['cli.install'] = () => Promise.reject(new Error('EACCES'));
  responses['cli.uninstall'] = () => Promise.reject(new Error('busy'));
  v = await page();
  await click(button(v.host, 'Install command line tool'));
  await flush();
  assert.equal(button(v.host, 'Install command line tool').disabled, false, 'usable again after the failure');
  await v.unmount();
  responses['cli.status'] = status({ installed: true });
  v = await page();
  await click(button(v.host, 'Remove'));
  await flush();
  await v.unmount();
  responses['cli.status'] = () => Promise.reject(new Error('gone'));
  v = await page();
  await v.unmount();
  const t = toasts();
  assert.equal(t.length, 3);
  assert.match(t[0], /Couldn't install the mopilot command: EACCES/);
  assert.match(t[1], /Couldn't remove the mopilot command: busy/);
  assert.match(t[2], /Couldn't read the command line tool: gone/);
});

test('Reinstall is offered beside Remove only when the installed command is out of date', async () => {
  responses['cli.status'] = status({ installed: true, outdated: true });
  const { host, unmount } = await page();
  try {
    assert.equal(buttons(host, 'Remove').length, 1);
    assert.equal(buttons(host, 'Reinstall').length, 1);
    responses['cli.install'] = status({ installed: true, outdated: false });
    await click(button(host, 'Reinstall'));
    await flush();
    assert.equal(buttons(host, 'Reinstall').length, 0);
    assert.equal(buttons(host, 'Remove').length, 1);
  } finally {
    await unmount();
  }
});

test('another edition’s command keeps Install off and says whose it is', async () => {
  responses['cli.status'] = status({ other: 'MoPilot Dogfood' });
  const { host, unmount } = await page();
  try {
    assert.match(text(row(host, 'mopilot command')), /belongs to MoPilot Dogfood/);
    assert.equal(button(host, 'Install command line tool').disabled, true);
  } finally {
    await unmount();
  }
});

test('the command’s file gone or replaced by hand: Remove is still offered while the choice is kept or the app listens', async () => {
  responses['cli.uninstall'] = status({ listening: false });
  for (const left of [{ kept: true, listening: false }, { listening: true }, { kept: true, conflict: true }]) {
    responses['cli.status'] = status(left);
    const { host, unmount } = await page();
    try {
      await click(button(host, 'Remove'));
      await flush();
      assert.equal(buttons(host, 'Remove').length, 0);
    } finally {
      await unmount();
    }
  }
  assert.equal(calls.filter((c) => c[0] === 'cli.uninstall').length, 3);
});

test('hidden where main says it is not available (Windows), and while it is still unread', async () => {
  responses['cli.status'] = status({ enabled: false });
  const { host, unmount } = await page();
  try {
    assert.equal(buttons(host, 'Install command line tool').length, 0);
    assert.doesNotMatch(text(host), /Command line tool/);
  } finally {
    await unmount();
  }
});

test('hidden while cli.enabled is off', async () => {
  ctl.flags['cli.enabled'] = false;
  responses['cli.status'] = status();
  const { host, unmount } = await page();
  try {
    assert.equal(buttons(host, 'Install command line tool').length, 0);
    assert.doesNotMatch(text(host), /Command line tool/);
  } finally {
    await unmount();
  }
});

test('a page closed before the status arrives sets nothing', async () => {
  let answer: (s: any) => void = () => undefined;
  responses['cli.status'] = () => new Promise((r) => (answer = r));
  const { unmount } = await page();
  await unmount();
  answer(status());
  await flush();
});

test('the Labs page is a section of Settings and lists what Labs has', async () => {
  responses['labs.list'] = [
    {
      key: 'molly',
      name: 'Bots',
      line: 'Named agents that keep a to-do list.',
      needs: null,
      restart: false,
      on: false,
      choice: null,
      locked: null,
    },
  ];
  useStore.setState({ route: { name: 'settings' } });
  const v = await render(h(Settings, { section: 'labs' }));
  await flush();
  assert.match(text(v.host), /Bots/);
  delete responses['labs.list'];
});
