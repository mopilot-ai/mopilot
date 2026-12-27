// Where "Move to project" is asked from: the palette's row, a chat on a machine, and main told of a `!` command while it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { mockSource } from './support/stubs.ts';

const told: [string, boolean][] = [];
const running: number[] = [];
let fail = false;
installNativeStub({ pty: {}, chats: { command: (id: string, on: boolean) => told.push([id, on]) } });
const real = await import('../src/lib/hostChats.ts');
mockSource('src/lib/hostChats.ts', { ...real, onMachineNow: (id: string) => id === 'on-studio' });
const { useMoveChat } = await import('../src/store/moveChat.ts');
mockSource('src/harness/polyfills/shell.ts', {
  parseBang: () => null,
  runShell: async () => {
    running.push(told.length);
    if (fail) throw new Error('no shell');
    return { cwd: '/work' };
  },
  shellAttachment: () => ({ name: 'out', text: 'out' }),
});
const { paletteActions } = await import('../src/session/actionCatalog.ts');
const { runBang } = await import('../src/components/composer/ComposerCommands.ts');

const row = (chatId: string | null) =>
  paletteActions({ chatId, pinned: false, folder: '/work', compactBlocked: null }).find((r) => r.id === 'chat-move')!;

test('the palette opens the dialog for the open chat, and dims the row where a chat can never move', () => {
  assert.equal(row(null).unavailable, 'Open a chat first');
  assert.equal(row('on-studio').unavailable, 'Not on a machine chat');
  assert.equal(row('c1').unavailable, null);
  row('c1').run();
  assert.equal(useMoveChat.getState().chatId, 'c1');
});

test('main is told when a `!` command of a chat starts and ends, also when it fails', async () => {
  await runBang('c1', 'ls');
  fail = true;
  assert.equal(await runBang('c1', 'ls'), false);
  // each ran between its two words to main
  assert.deepEqual(running, [1, 3]);
  assert.deepEqual(told, [
    ['c1', true],
    ['c1', false],
    ['c1', true],
    ['c1', false],
  ]);
  // a new chat's command has no chat to hold
  assert.equal(await runBang(null, 'ls'), false);
  assert.equal(told.length, 4);
});
