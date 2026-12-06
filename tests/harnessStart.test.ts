// The one start rule (shared/harnessStart.mjs) this Mac, a machine and the phone follow: what a new chat asks for, what runs when it can't, when nothing can, and what is said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agentIdOf,
  basicIdOf,
  kindOfAgent,
  resolveStart,
  rowsStartInput,
  startBlocked,
  startNote,
  startPrefsOf,
  wantedKind,
} from '../shared/harnessStart.mjs';

const label = (k: string) => ({ codex: 'Codex', claude: 'Claude Code', 'acp:kimi': 'Kimi' })[k] ?? k;
const none = { codex: false, claude: false };

test('kinds and agent ids name each other', () => {
  assert.equal(basicIdOf('acp:kimi'), 'kimi');
  assert.equal(basicIdOf('codex'), null);
  assert.equal(basicIdOf(undefined as any), null);
  assert.equal(agentIdOf('acp:kimi'), 'kimi');
  assert.equal(agentIdOf('claude'), 'claude');
  assert.equal(kindOfAgent('kimi'), 'acp:kimi');
  assert.equal(kindOfAgent('codex'), 'codex');
  assert.equal(kindOfAgent('acp:kimi'), 'acp:kimi');
});

test('a new chat asks for its own pick, else the last used while new chats follow it, else the saved default', () => {
  assert.equal(wantedKind({ pick: 'claude', last: 'acp:kimi', followLast: true, saved: 'codex' }), 'claude');
  assert.equal(wantedKind({ pick: null, last: 'acp:kimi', followLast: true, saved: 'codex' }), 'acp:kimi');
  assert.equal(wantedKind({ last: 'acp:kimi', followLast: false, saved: 'codex' }), 'codex');
  assert.equal(wantedKind({ last: null, followLast: true, saved: 'codex' }), 'codex');
});

test("the prefs say where new chats start, with each machine's last agent; an older prefs file follows the last used", () => {
  assert.deepEqual(
    startPrefsOf(
      {
        lastHarness: 'claude',
        newChatStart: 'default',
        hostPicks: { box: { agent: 'kimi', model: 'k2' }, bad: { model: 'x' }, gone: null },
      },
      'codex',
    ),
    { saved: 'codex', last: 'claude', followLast: false, machines: { box: 'kimi' } },
  );
  assert.deepEqual(startPrefsOf({ hostPicks: 'nope' }, 'claude'), { saved: 'claude', last: null, followLast: true, machines: {} });
  assert.deepEqual(startPrefsOf(null, 'codex'), { saved: 'codex', last: null, followLast: true, machines: {} });
});

test("a place's rows read as what can run: ready runs, checking may, signed out and missing say why, an unlisted first-tier one is missing", () => {
  assert.deepEqual(
    rowsStartInput([
      { kind: 'claude', state: 'checking' },
      { kind: 'acp:kimi', state: 'ready' },
      { kind: 'acp:gemini', state: 'signin' },
    ]),
    {
      usable: { codex: false, claude: false },
      pending: { codex: false, claude: true },
      why: { codex: 'missing', claude: 'checking' },
      basics: [
        { id: 'kimi', state: 'admitted' },
        { id: 'gemini', state: 'signin' },
      ],
    },
  );
  assert.deepEqual(
    rowsStartInput([
      { kind: 'codex', state: 'ready' },
      { kind: 'claude', state: 'signin' },
    ]).why,
    { claude: 'signin' },
  );
});

test('nothing that can run, nor anything being looked for, blocks the start with the asked-for one’s reason', () => {
  const first = { saved: 'codex', usable: none, pending: none, why: { codex: 'signin' as const }, basics: [] };
  assert.equal(startBlocked(first, resolveStart(first)), 'signin');
  const unsaid = { ...first, why: {} };
  assert.equal(startBlocked(unsaid, resolveStart(unsaid)), 'unusable');
  // a first-tier one still being looked for may yet run
  const looking = { ...first, pending: { codex: false, claude: true } };
  assert.equal(startBlocked(looking, resolveStart(looking)), null);
  // a basic one asked for: its own state, or missing when it is not listed
  const basic = { saved: 'acp:kimi', usable: none, pending: none, basics: [{ id: 'kimi', state: 'signin' }] };
  assert.equal(startBlocked(basic, resolveStart(basic)), 'signin');
  const gone = { ...basic, basics: [] };
  assert.equal(startBlocked(gone, resolveStart(gone)), 'missing');
  // a basic one that stands in can run; one that is the kind itself but not admitted cannot
  const stand = { ...first, basics: [{ id: 'kimi', state: 'admitted' }] };
  assert.equal(resolveStart(stand).kind, 'acp:kimi');
  assert.equal(startBlocked(stand, resolveStart(stand)), null);
  // a basic kind that isn't admitted says the asked-for one's own state
  assert.equal(startBlocked(basic, { saved: 'acp:kimi', kind: 'acp:kimi', firstTier: 'codex', fallback: null }), 'signin');
  assert.equal(startBlocked(gone, { saved: 'acp:kimi', kind: 'acp:kimi', firstTier: 'codex', fallback: null }), 'missing');
  // a basic one still being checked may yet run: kept while nothing else can, never refused
  const checking = { ...basic, basics: [{ id: 'kimi', state: 'checking' }] };
  assert.deepEqual(resolveStart(checking), { saved: 'acp:kimi', kind: 'acp:kimi', firstTier: 'codex', fallback: null });
  assert.equal(startBlocked(checking, resolveStart(checking)), null);
  assert.equal(resolveStart({ ...checking, usable: { codex: true, claude: false } }).kind, 'codex');
  // a place still settling what it has never refuses
  assert.equal(startBlocked({ ...first, settling: true }, resolveStart(first)), null);
  // what can run is not blocked
  const ok = { ...first, usable: { codex: false, claude: true } };
  assert.equal(startBlocked(ok, resolveStart(ok)), null);
});

test('a remembered harness that cannot run gives way to the saved default first, while that can run, saying why', () => {
  const input = { saved: 'acp:kimi', usable: { codex: true, claude: true }, pending: none, basics: [{ id: 'kimi', state: 'signin' }] };
  // without the saved default the rule's own stand-in (Codex first)
  assert.equal(resolveStart(input).kind, 'codex');
  assert.deepEqual(resolveStart(input, 'claude'), { saved: 'acp:kimi', kind: 'claude', firstTier: 'claude', fallback: 'signin' });
  // the remembered one runs, or is the saved default itself: as asked
  const ok = { ...input, basics: [{ id: 'kimi', state: 'admitted' }] };
  assert.equal(resolveStart(ok, 'claude').kind, 'acp:kimi');
  assert.equal(resolveStart(input, 'acp:kimi').kind, 'codex');
  // the saved default can't run either: the rule's own stand-in
  assert.equal(resolveStart({ ...input, usable: { codex: true, claude: false } }, 'claude').kind, 'codex');
  assert.equal(resolveStart({ ...input, usable: { codex: true, claude: false } }, 'acp:gone').kind, 'codex');
  // nothing first-tier runs and the remembered one is blocked: a saved basic one that runs stands in, saying why
  const blocked = {
    saved: 'codex',
    usable: none,
    pending: none,
    why: { codex: 'signin' as const },
    basics: [{ id: 'kimi', state: 'admitted' }],
  };
  assert.equal(resolveStart(blocked).kind, 'acp:kimi');
  const nothing = { ...blocked, basics: [] };
  assert.deepEqual(resolveStart(nothing, 'claude'), { saved: 'codex', kind: 'codex', firstTier: 'codex', fallback: null });
  const savedBasic = { ...nothing, basics: [{ id: 'kimi', state: 'admitted' }] };
  // a saved default still being checked may yet run, so it stands in
  assert.deepEqual(resolveStart({ ...savedBasic, basics: [{ id: 'kimi', state: 'checking' }] }, 'acp:kimi'), {
    saved: 'codex',
    kind: 'acp:kimi',
    firstTier: 'codex',
    fallback: 'signin',
  });
});

test('the note says the stand-in, or that nothing is ready here or on the machine, in one wording', () => {
  const d = { saved: 'acp:kimi', kind: 'codex', fallback: 'signin' as const };
  assert.equal(startNote(d, label), 'Kimi isn’t signed in; new chats start in Codex');
  assert.equal(startNote(d, label, { place: 'box' }), 'Kimi isn’t signed in on box; new chats start in Codex');
  assert.equal(startNote({ ...d, fallback: null }, label), null);
  const blocked = { saved: 'codex', kind: 'codex', fallback: null };
  assert.equal(startNote(blocked, label, { blocked: 'missing' }), 'Codex isn’t installed; no agent is ready on this Mac');
  assert.equal(startNote(blocked, label, { blocked: 'off', place: 'box' }), 'Codex is turned off on box; no agent is ready there');
});
