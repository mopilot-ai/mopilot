// How the command line's work shows: the mark on a message it sent (shared/cliMark.mjs) in what the thread parses, in an
// export, on screen and in the phone's rows; and the card a call of its raises, which says the command line asked.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement as h } from 'react';
import { mockStore, autoMock, stubComponent, render, setStore, impl, resetStore } from './support/thread-kit.ts';
import { transcriptMarkdown } from '../src/session/transcript.ts';

const require = createRequire(import.meta.url);
const { parseUserText } = require('../shared/userText.mjs');
const { CLI_MARK, withCliMark, CLI_MARK_RE } = require('../shared/cliMark.mjs');
const { asCommandLine, askedByCommandLine, cardParams, ASKED_BY_CLI } = require('../electron/cli/origin.cjs');
const { rowsOf } = require('../electron/capabilities/browser/chromePanelLive.cjs');
const { hostCard } = require('../electron/capabilities/browser/chromePanelHostCard.cjs');

mockStore();
autoMock('src/components/markdown/Markdown.tsx', 'md', { Markdown: stubComponent('Markdown'), CodeBlock: stubComponent('CodeBlock') });
autoMock('src/components/ui/Popover.tsx', 'popover', { Tooltip: ({ children }: any) => children });
autoMock('src/components/thread/PeerMessages.tsx', 'peer', { PeerContext: (await import('react')).createContext([]) });
autoMock('src/session/harness/claude.ts', 'claude', { useCommandProvider: () => null });
autoMock('src/session/open.ts', 'open', { openMessageLink: (...a: any[]) => impl['open:openMessageLink']?.(...a) });
const { UserMessage } = await import('../src/components/thread/view/UserMessage.tsx');

beforeEach(() => {
  resetStore();
  setStore({ threads: { c1: { id: 'c1', cwd: '/repo' } } });
});

test('the mark is the last line of a message, read back as a flag and not as text', () => {
  assert.equal(withCliMark('fix it'), `fix it\n\n${CLI_MARK}`);
  const parsed = parseUserText(withCliMark('fix it'));
  assert.deepEqual([parsed.text, parsed.viaCli], ['fix it', true]);
  // Claude Code's attachment lines after it do not hide it
  assert.equal(parseUserText(`${withCliMark('fix it')}\n@/tmp/a.png`).viaCli, true);
  // a line in the middle of a message is the user's own text; no mark is no flag
  assert.equal(parseUserText(`see ${CLI_MARK} here`).viaCli, undefined);
  assert.equal(parseUserText(`a\n\n${CLI_MARK}\n\nmore`).viaCli, undefined);
  assert.equal(parseUserText('plain').viaCli, undefined);
  assert.ok(CLI_MARK_RE.test(withCliMark('x')));
});

test('an export says where a message came from', () => {
  const turns = [
    { id: 't', status: 'completed', items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: withCliMark('fix it') }] }] },
  ];
  const md = transcriptMarkdown('Chat', turns as any);
  assert.match(md, /## User\n\nfix it\n\n_Sent from the command line_/);
  assert.doesNotMatch(md, /\[Sent from the command line\]/);
});

test('the transcript shows a small mark under the message, live and from history alike', async () => {
  const item = (text: string) => ({ type: 'userMessage', id: 'u1', content: [{ type: 'text', text }] });
  const view = (text: string) => h(UserMessage, { threadId: 'c1', turnId: 't1', userIndex: 0, canEdit: false, item: item(text) } as any);
  let v = await render(view(withCliMark('fix it')));
  assert.equal(v.$('.user-bubble')?.textContent, 'fix it');
  const mark = v.$('[data-kind="via-cli"]');
  assert.equal(mark?.textContent, 'via command line');
  assert.ok(mark?.querySelector('svg'));
  await v.unmount();
  v = await render(view('typed in the app'));
  assert.equal(v.$('[data-kind="via-cli"]'), null);
  await v.unmount();
});

test('a call the command line made raises a card that says so; any other call raises none of that', async () => {
  assert.equal(askedByCommandLine(), false);
  assert.deepEqual(cardParams({ command: 'ls' }), { command: 'ls' });
  const inside = await asCommandLine(async () => {
    await new Promise((r) => setTimeout(r, 1));
    return [askedByCommandLine(), cardParams({ command: 'ls' })];
  });
  assert.deepEqual(inside, [true, { command: 'ls', asked: 'command line' }]);
  const params = { kind: 'terminalTab', harness: 'claude', cwd: '/r', command: 'ls', tool: 'run_in_terminal' };
  assert.match(hostCard({ ...params, asked: 'command line' }, 'Claude Code').detail, /Asked by the command line\./);
  assert.doesNotMatch(hostCard(params, 'Claude Code').detail, /Asked by/);
  assert.equal(ASKED_BY_CLI, 'Asked by the command line.');
});

test('a message the command line sent carries an optional via field for the phone, without its mark line', () => {
  const user = (text: string) => ({ type: 'userMessage', content: [{ type: 'text', text }] });
  const { rows } = rowsOf([{ items: [user('fix it\n\n[Sent from the command line]'), user('typed here')] }]);
  assert.deepEqual(rows, [
    { role: 'user', text: 'fix it', via: 'cli' },
    { role: 'user', text: 'typed here' },
  ]);
});

test('a person’s own text that contains the mark’s line loses nothing: only the line the server put at the end is the mark', () => {
  const middle = `first\n\n${CLI_MARK}\n\nlast`;
  assert.equal(parseUserText(middle).text, middle);
  assert.equal(parseUserText(middle).viaCli, undefined);
  // the same line twice: the one at the end is read as the mark, the one in the middle stays
  const twice = withCliMark(`quote:\n\n${CLI_MARK}\n\nthen more`);
  const parsed = parseUserText(twice);
  assert.equal(parsed.text, `quote:\n\n${CLI_MARK}\n\nthen more`);
  assert.equal(parsed.viaCli, true);
});
