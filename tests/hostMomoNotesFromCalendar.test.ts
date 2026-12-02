// MoMo's notes from connected calendar events (#5474 Function 2, design chapter 2: "Calendar · Acme sync" lines): the events a notice pass read go to the same tool-less model as the mails; each is a non-owner source bound to that event, checked by code like a mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventSource, eventSourceId, eventsForNotes, notesPrompt, readSummary } from '../shared/momoCore/noteMail.ts';
import { emptyTree } from '../shared/momoCore/notes.ts';
// @ts-ignore: plain ESM without declarations
import { notesFromMail } from '../host/src/momoNotesMail.mjs';
import { world } from './support/host/momoCoreWorld.ts';
import { rig } from './support/host/momoNoticeRig.ts';

const ID = () => 'r1';
const NOW = new Date('2026-11-27T12:00:00Z');
const PERSON = { name: 'maya', email: 'maya@x.com' };
const acme = (over: object = {}) => ({
  id: 'm1',
  threadId: 't1',
  from: 'Ana <ana@acme.com>',
  to: ['maya@x.com'],
  cc: [],
  subject: 'Re: Acme renewal',
  date: '2026-11-27T10:00:00Z',
  headers: {},
  labels: ['INBOX'],
  body: 'Hi Maya, the Acme renewal is signed for 200 seats starting January 5.',
  ...over,
});
const add = (over: object = {}) => ({
  type: 'add',
  title: 'Acme',
  kind: 'company',
  text: 'Acme renewal is signed for 200 seats',
  sourceId: 'gmail:m1',
  quote: 'the Acme renewal is signed for 200 seats',
  ...over,
});

const sync = (over: object = {}) => ({
  id: 'e1',
  status: 'confirmed',
  summary: 'Acme sync',
  description: 'Agreed: the $48k price holds if we start Dec 1.',
  location: 'Zoom',
  organizer: { email: 'dana@acme.com' },
  updated: '2026-11-27T09:00:00Z',
  start: { dateTime: '2026-11-27T15:00:00Z' },
  end: { date: '2026-11-27' },
  ...over,
});

test('a calendar event is a non-owner source bound to the event and named by its title; cancelled and repeated ones are not noted', () => {
  const s = eventSource(sync() as any);
  assert.deepEqual(
    { id: s.id, kind: s.kind, threadId: s.threadId, title: s.title, owner: s.owner, at: s.at },
    {
      id: 'gcal:e1:2026-11-27T09:00:00Z',
      kind: 'event',
      threadId: 'gcal:e1',
      title: 'Acme sync',
      owner: false,
      at: '2026-11-27T09:00:00.000Z',
    },
  );
  assert.equal(
    s.text,
    'Event: Acme sync\nWhen: 2026-11-27T15:00:00Z to 2026-11-27\nWhere: Zoom\nOrganizer: dana@acme.com\n\nAgreed: the $48k price holds if we start Dec 1.',
  );
  // a bare event: no title, no place, no organizer, no times, no updated (its etag versions it)
  const bare = eventSource({ id: 'e2', status: 'confirmed', etag: 'x' } as any);
  assert.deepEqual([bare.id, 'title' in bare, bare.at], ['gcal:e2:x', false, new Date(0).toISOString()]);
  assert.equal(bare.text, 'Event: \nWhen: unknown to unknown\n\n');
  assert.equal(eventSourceId({ id: 'e3' }), 'gcal:e3:');
  assert.equal(eventSource(sync({ updated: 'soon' }) as any).at, new Date(0).toISOString());
  assert.deepEqual(
    eventsForNotes([sync(), sync(), sync({ id: 'e9', status: 'cancelled' }), null as any, sync({ id: 'e4' })] as any).map((e) => e.id),
    ['e1', 'e4'],
  );
  const p = notesPrompt([], emptyTree(), PERSON, NOW, ID, [sync() as any]);
  assert.match(p, /Source gcal:e1:2026-11-27T09:00:00Z \(thread gcal:e1\):/);
  assert.match(p, /Source: Calendar/);
  // an event with no title is still shown, under its id
  assert.match(
    notesPrompt([], emptyTree(), PERSON, NOW, ID, [{ id: 'e5', status: 'confirmed' } as any]),
    /Source gcal:e5: \(thread gcal:e5\):/,
  );
  assert.equal(readSummary(2, 1, 1), 'Read 2 messages and 1 event, updated 1 note.');
  assert.equal(readSummary(0, 0, 3), 'Read 0 messages and 3 events, updated 0 notes.');
});

test('on the Host: an event line is written from a quote of the event and shown as "Calendar · <title>"; mails and events share a batch', async (t) => {
  const w = await world(t);
  let prompt = '';
  const model = {
    complete: async (p: string) => (
      (prompt = p),
      JSON.stringify({
        ops: [
          add(),
          {
            type: 'add',
            title: 'Acme',
            kind: 'company',
            text: 'The $48k price holds if we start Dec 1',
            sourceId: 'gcal:e1:2026-11-27T09:00:00Z',
            quote: 'the $48k price holds if we start Dec 1',
          },
        ],
      })
    ),
  };
  const out = await notesFromMail({
    mails: [acme()],
    events: [sync(), sync({ id: 'e8', status: 'cancelled' })],
    notes: w.notes,
    model,
    person: PERSON,
    now: () => w.clock.at,
    randomId: ID,
  });
  assert.deepEqual(out, { read: 1, events: 1, updated: 1, rejected: 0, failed: 0, summary: 'Read 1 message and 1 event, updated 1 note.' });
  assert.match(prompt, /Source gmail:m1/);
  assert.match(prompt, /Source gcal:e1/);
  const labels = w.notes.view()[0].lines.flatMap((l: any) => l.sources.map((s: any) => s.label));
  assert.deepEqual(labels, ['Gmail · Re: Acme renewal', 'Calendar · Acme sync']);
  // removing Google lets go of the event line too
  assert.deepEqual(await w.notes.forgetSource(['mail', 'event'], 'Google', 'owner'), { forgot: 2 });
  // a failed batch of events is counted and reported in the same words
  const reports: string[] = [];
  const failing = { complete: async () => 'nope' };
  const bad = await notesFromMail({
    mails: [],
    events: [sync()],
    notes: w.notes,
    model: failing,
    person: PERSON,
    now: () => 0,
    randomId: ID,
    report: (m: string) => reports.push(m),
  });
  assert.deepEqual([bad!.failed, bad!.events], [1, 0]);
  assert.match(reports[0], /could not take notes from 1 mail\(s\) or event\(s\)/);
});

test('the notice pass hands the events it read to the notes as well', async (t) => {
  const w = rig(t);
  const seen: any[] = [];
  const service = w.home.service;
  w.home.service = (name: string) =>
    name === 'notes'
      ? {
          tree: () => emptyTree(),
          ops: async (raw: unknown[], ctx: any) => (seen.push(ctx), { applied: [], rejected: [], suggestions: [] }),
        }
      : service(name);
  w.world.events.push(
    {
      ...sync({
        id: 'ev1',
        start: { dateTime: '2026-11-24T15:00:00Z' },
        end: { dateTime: '2026-11-24T15:30:00Z' },
        updated: '2026-11-24T11:00:00Z',
      }),
    },
    { ...sync({ id: 'ev2', status: 'cancelled', start: { dateTime: '2026-11-24T16:00:00Z' }, updated: '2026-11-24T11:00:00Z' }) },
  );
  w.answers.push(
    JSON.stringify({ verdict: 'quiet', reason: 'r', matterKey: 'calendar:ev1' }),
    JSON.stringify({ ops: [add({ sourceId: 'gcal:ev1:2026-11-24T11:00:00Z' })] }),
  );
  assert.equal((await w.notice.tick()).did?.[0], 'pass');
  assert.deepEqual(
    seen.flatMap((c) => c.sources.map((s: any) => [s.kind, s.id])),
    [['event', 'gcal:ev1:2026-11-24T11:00:00Z']],
  );
  assert.equal(w.notice.views.state().lastNotes!.summary, 'Read 0 messages and 1 event, updated 0 notes.');
});
