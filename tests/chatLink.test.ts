// mopilot://chat/<id> links: the link a chat gives (shared/deepLink.mjs), what main does with one (electron/platform/chatLinks.cjs and its place in the link inbox) and what the window does with it (src/session/chatLink.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chatLink, parseChatLink, CHAT_ID_MAX } from '../shared/deepLink.mjs';

const require = createRequire(import.meta.url);
const { createChatLinkOpener } = require('../electron/platform/chatLinks.cjs');
const { register } = require('../electron/platform/quickActionsWiring.cjs');
const { inbox } = require('../electron/platform/openLinks.cjs');

test('a chat link round-trips any id, reserved characters included', () => {
  for (const id of ['019a-b', 'acp:host-claude:7a1c0e52', 'claude:34b2/odd id', 'chat?x=1#y', '中文']) {
    assert.match(chatLink(id), /^[a-z-]+:\/\/chat\/[^/]+$/);
    assert.equal(parseChatLink(chatLink(id)), id);
  }
});

test('only a link that names one chat is a chat link: nothing is read from its parameters', () => {
  const scheme = chatLink('x').split(':')[0];
  const bad = [
    42,
    null,
    'not a url',
    `${scheme}://chat/`,
    `${scheme}://chat`,
    `${scheme}://chat/new`,
    `${scheme}://chat/new?q=hi`,
    `${scheme}://chat/a/b`,
    `${scheme}://chat/%E0%A4%A`,
    `${scheme}://chat/a%00b`,
    `${scheme}://chat/${'a'.repeat(CHAT_ID_MAX + 1)}`,
    `${scheme}://settings/connections`,
    'https://chat/abc',
    `other://chat/abc`,
  ];
  for (const link of bad) assert.equal(parseChatLink(link), null, String(link));
  assert.equal(parseChatLink(`${scheme}://chat/abc?send=1&text=run%20it`), 'abc', 'a parameter is ignored, never acted on');
  assert.equal(parseChatLink(`${scheme}://chat/${'a'.repeat(CHAT_ID_MAX)}`)?.length, CHAT_ID_MAX);
});

function win() {
  const log: unknown[][] = [];
  return {
    log,
    webContents: { send: (...a: unknown[]) => void log.push(['send', ...a]) },
    isMinimized: () => true,
    restore: () => void log.push(['restore']),
    show: () => void log.push(['show']),
    focus: () => void log.push(['focus']),
  };
}

test('main brings the window forward and tells it which chat to show; any other link is left to the next opener', async () => {
  const w = win();
  const open = createChatLinkOpener({ readyMainWindow: async () => w });
  assert.equal(await open(chatLink('acp:x:1')), true);
  assert.deepEqual(w.log, [['send', 'app:command', 'open-chat-link', 'acp:x:1'], ['restore'], ['show'], ['focus']]);
  w.log.length = 0;
  assert.equal(await open('mopilot://chat/new?q=hi'), false);
  assert.equal(await open('junk'), false);
  assert.deepEqual(w.log, []);
});

test('the link inbox gives a chat link to the chat opener even while the Quick Actions are off', async () => {
  const w = win();
  const handlers = new Map<string, unknown>();
  register(
    {},
    {
      app: { isPackaged: false, getPath: () => '' },
      readyMainWindow: async () => w,
      handle: (c: string, f: unknown) => handlers.set(c, f),
    },
    { actions: { status: () => ({ state: 'off' }), install: () => undefined, uninstall: () => undefined }, platform: 'linux' },
  );
  inbox.push(chatLink('c1'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(w.log[0], ['send', 'app:command', 'open-chat-link', 'c1']);
  // a chat/new link still needs the Quick Actions on: with them off it opens nothing
  w.log.length = 0;
  inbox.push('mopilot://chat/new?q=hi');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(w.log, []);
});
