// The Bots page's shared parts: what each kind of item event says, who wrote a comment, which event is the latest one worth showing, and a time.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { stubWords } from './support/botLeaves.ts';

stubWords(mock);
const { authorOf, initialOf, eventText, lastEvent, when, Status, Card, Words } = await import('../src/components/bots/parts.tsx');

const event = (kind: string, data: any = {}) => ({ id: 1, kind, actor: 'bot', data, at: 1 });

test('each kind of event reads in plain words', () => {
  assert.equal(eventText(event('comment', { text: 'Looks good' })), 'Looks good');
  assert.equal(eventText(event('comment')), 'A comment');
  assert.equal(eventText(event('status', { from: 'working', to: 'needs_you', note: 'Ready?' })), 'Working → Needs you: Ready?');
  assert.equal(eventText(event('status', { from: 'weird', to: 'planned' })), 'weird → Planned');
  assert.equal(eventText(event('ask', { ask: { text: 'Which one?' } })), 'Which one?');
  assert.equal(eventText(event('ask', { ask: null })), 'A question');
  assert.equal(
    eventText(event('link', { kind: 'pr', ref: 'https://example.test/pr/1' })),
    'Linked a pull request: https://example.test/pr/1',
  );
  assert.equal(eventText(event('link', { kind: 'file', ref: 'notes/plan.md' })), 'Linked a file: notes/plan.md');
  assert.equal(eventText(event('link', { kind: 'url', ref: 'https://example.test' })), 'Linked https://example.test');
  // an id is never shown
  assert.equal(eventText(event('link', { kind: 'session', ref: '01a2-b3' })), 'Linked a worker chat');
  assert.equal(eventText(event('link', { kind: 'automation', ref: 'w-1' })), 'Linked a reminder or schedule');
  assert.equal(eventText(event('create', { status: 'working' })), 'Opened as Working');
  assert.equal(eventText(event('create', {})), 'Opened as undefined');
  assert.equal(eventText(event('snooze')), 'Snoozed');
  assert.equal(eventText(event('other')), 'Updated');
  assert.equal(eventText(event('status', {})), 'undefined → undefined');
});

test('a question kept without its words is still a question, and a bot with no name has an empty mark', () => {
  assert.equal(eventText(event('ask', { ask: {} })), 'A question');
  assert.equal(eventText(event('ask', { ask: 'Which one?' })), 'A question');
  assert.match(eventText(event('link', {})), /^Linked /);
  assert.equal(eventText(event('link', { kind: 'file' })), 'Linked a file: ');
  assert.equal(initialOf({ name: '' }), '');
  assert.equal(initialOf({ name: '\u{1F419} Scout' }), '\u{1F419}');
});

test('the latest comment or status change is the one an item card shows, and a create alone is none', () => {
  const item: any = {
    events: [
      event('create', { status: 'working' }),
      event('link', { kind: 'pr', ref: 'u' }),
      event('status', { from: 'working', to: 'done' }),
    ],
  };
  assert.equal(lastEvent(item)?.kind, 'status');
  assert.equal(lastEvent({ events: [event('create', { status: 'working' })] } as any), null);
  assert.equal(lastEvent({ events: [] } as any), null);
  assert.match(when(Date.UTC(2026, 11, 1, 12, 0, 0)), /2026|Dec/);
});

test('a comment names who wrote it, and its words render as Markdown', async () => {
  assert.deepEqual(
    ['owner', 'bot', 'mopilot', 'outside'].map((actor) => authorOf({ name: 'Molly' }, actor)),
    ['You', 'Molly', 'Molly', 'Someone outside'],
  );
  const view = await render(h(Words, { text: '**Done**', cwd: '/tmp/molly' }));
  assert.equal(view.host.querySelector('.md')!.textContent, '**Done**');
  await view.unmount();
});

test('an unknown status shows its own word', async () => {
  const view = await render(h(Status, { status: 'odd' as any }));
  assert.equal(view.host.textContent, 'odd');
  await view.unmount();
});

test('a card without a title or meta draws only its children', async () => {
  const view = await render(h(Card, null, h('p', null, 'body')));
  assert.equal(view.host.textContent, 'body');
  await view.unmount();
});
