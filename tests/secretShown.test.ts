// A sent message that gave its agent a secret shows the secret's name as a chip and never the line with its file; taken back into the box it is a chip again.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, callsTo, stubComponent, render, settle, setStore, impl, resetStore, native } from './support/thread-kit.ts';
import { givenSecrets, handedOver, secretNote } from '../shared/secretShape.mjs';
import { parseUserText } from '../shared/userText.mjs';

mockStore();
autoMock('src/components/markdown/Markdown.tsx', 'md', { Markdown: stubComponent('Markdown'), CodeBlock: stubComponent('CodeBlock') });
autoMock('src/components/ui/Popover.tsx', 'popover', { Tooltip: ({ children }: any) => children });
autoMock('src/components/thread/PeerMessages.tsx', 'peer', { PeerContext: (await import('react')).createContext([]) });
autoMock('src/session/harness/claude.ts', 'claude', { useCommandProvider: () => null });
autoMock('src/session/open.ts', 'open');
autoMock('src/session/clipboard.ts', 'clipboard');
autoMock('src/store/send.ts', 'send');
autoMock('src/store/session/runSemantic.ts', 'semantic');
const { UserMessage } = await import('../src/components/thread/view/UserMessage.tsx');
const { chipsOf, giveSecretsBack, setChips } = await import('../src/store/secretChips.ts');

const at = (name: string) => ({ name, path: `/data/secrets/files/0123456789abcdef01234567/${name}` });
const note = (...names: string[]) => secretNote(names.map(at));
let rows: any[] = [];

beforeEach(() => {
  resetStore();
  setStore({ threads: { c1: { id: 'c1', cwd: '/repo' } } });
  setChips('c1', []);
  rows = [
    { id: 's1', name: 'API_KEY', chatId: 'c1', usedAt: 1 },
    { id: 's2', name: 'API_KEY', chatId: 'c2', usedAt: 1 },
  ];
  (native as any).secrets = { list: async () => rows };
  impl['semantic:runSemantic'] = async () => ({ ok: true, value: true });
});

const message = (text: string) =>
  h(UserMessage, {
    threadId: 'c1',
    turnId: 't1',
    userIndex: 0,
    canEdit: true,
    item: { type: 'userMessage', id: 'u1', content: [{ type: 'text', text }] },
  } as any);
const edit = (v: any) => v.$('button[aria-label="Edit message"]').click();

test('the lines for the agent are taken out of the words wherever the app put them, and nothing else is', () => {
  const words = 'deploy it\n\n  indented\n\n\nand test';
  assert.deepEqual(givenSecrets(`${words}\n\n${note('API_KEY', 'DB_2')}`), { names: ['API_KEY', 'DB_2'], text: words });
  assert.deepEqual(givenSecrets(note('API_KEY')), { names: ['API_KEY'], text: '' });
  // Claude Code puts its attachments' lines after the text
  assert.deepEqual(givenSecrets(`look\n\n${note('API_KEY')}\n@/tmp/a.png`)?.text, 'look\n@/tmp/a.png');
  assert.equal(givenSecrets('Saved secret santa is in the garden'), null);
  assert.equal(givenSecrets(words), null);
  const read = parseUserText(`look\n\n${note('API_KEY')}\n\n[Chrome tab: https://example.com/]`);
  assert.deepEqual([read.text, read.secrets, read.chromeTab], ['look', ['API_KEY'], 'https://example.com/']);
  assert.equal('secrets' in parseUserText(words), false);
  // and what another agent is handed still has neither the line nor the path
  assert.equal(handedOver(`look\n\n${note('API_KEY')}`), 'look');
});

test('the message shows the name as a chip, and copies what was typed', async () => {
  let v = await render(message(`deploy it\n\n${note('API_KEY')}`));
  assert.equal(v.$('.user-bubble')?.textContent, 'deploy it');
  assert.deepEqual(
    v.$$('.mention-chip').map((c: any) => c.textContent),
    ['API_KEY'],
  );
  assert.ok(!v.host.textContent!.includes('secrets/files'));
  v.$('.user-actions button')!.click();
  await settle();
  assert.equal(callsTo('clipboard:copyText').at(-1)?.[0], 'deploy it');
  await v.unmount();
  // one that only hands a secret over has no empty bubble
  v = await render(message(note('API_KEY')));
  assert.equal(v.$('.user-bubble'), null);
  assert.equal(v.$('.mention-chip')?.textContent, 'API_KEY');
  await v.unmount();
  v = await render(message('just words'));
  assert.equal(v.$('.mention-chip'), null);
  await v.unmount();
});

test('Edit puts the words back in the box and the secret beside them, saved as it was', async () => {
  const v = await render(message(`deploy it\n\n${note('API_KEY')}`));
  edit(v);
  await settle();
  assert.deepEqual(callsTo('send:giveBackToComposer').at(-1)?.slice(0, 2), ['c1', 'deploy it']);
  assert.deepEqual(
    chipsOf('c1').map(({ name, value, from }) => [name, value, from]),
    [['API_KEY', '', 's1']],
  );
  // a second time it is there already
  await giveSecretsBack('c1', ['API_KEY']);
  assert.equal(chipsOf('c1').length, 1);
  await v.unmount();
});

test('a secret deleted since is said to be, and a list that fails too', async () => {
  rows = rows.slice(1);
  await giveSecretsBack('c1', ['API_KEY']);
  assert.deepEqual(chipsOf('c1'), []);
  assert.deepEqual(callsTo('store:toast').at(-1), ['A secret of this message was deleted. Add it again.', 'error']);
  (native as any).secrets = { list: async () => Promise.reject(new Error('locked')) };
  await giveSecretsBack('c1', ['API_KEY']);
  assert.match(callsTo('store:toast').at(-1)![0], /^Couldn't add the message's secrets: locked/);
});
