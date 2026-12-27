// The sidebar row of a moved Claude Code chat, which goes on in a copy of its session: main's record joins the two, also once Claude Code has deleted the first transcript.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { impl, loadStore, resetAll } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
await import('../src/store/movedChatRows.ts');
const snap = await import('../src/store/sidebarSnapshot.ts');
const { archivedClaudeThreads, loadClaudeThreads } = await import('../src/session/harness/claude/threads.ts');
const { segmentNatives } = await import('../src/store/chats.ts');
const { noteChat } = await import('../src/harness/ownership.ts');
const st = () => S.useStore.getState();

const seg = (harness: string, nativeId: string) => ({ harness, nativeId, start: 0, count: null, model: null, handoff: null });
const old = { sessionId: 'old', customTitle: 'My chat', firstPrompt: 'hello', createdAt: 1000, lastModified: 5000, cwd: '/w/alpha' };
const copy = {
  ...old,
  sessionId: 'copy',
  customTitle: 'Copied',
  createdAt: 2000,
  lastModified: 90_000,
  cwd: '/w/beta',
  gitBranch: 'beta-branch',
};
/** Main's record of each chat, taken as boot takes it: which harness it began on, its sessions and that it moved. */
const recorded = (chats: Record<string, any[]>) => {
  for (const [id, segments] of Object.entries(chats)) noteChat(id, { kind: segments[0].harness, segments });
  S.useStore.setState({
    segments: Object.fromEntries(Object.entries(chats).filter(([, segments]) => segments.length > 1)),
    chatMoved: Object.fromEntries(Object.keys(chats).map((id) => [id, { cwd: '/w/beta', ran: [] }])),
  } as any);
};
const list = async (...rows: object[]) => {
  impl['claude.list'] = async () => rows;
  await loadClaudeThreads();
};
/** The rows the sidebar draws, as its project groups pick them. */
const shown = () => {
  const hidden = segmentNatives(st().segments);
  return st()
    .threadOrder.map((id: string) => st().threads[id])
    .filter((t: any) => t && !hidden.has(t.id));
};
beforeEach(() => {
  resetState();
  resetAll();
  recorded({ 'claude:old': [seg('claude', 'claude:old'), seg('claude', 'claude:copy')] });
});

test("the row keeps the chat's own words and has the time of its last turn, whichever session is newer", async () => {
  for (const rows of [
    [copy, old],
    [
      { ...old, lastModified: 90_000 },
      { ...copy, lastModified: 5000 },
    ],
  ]) {
    await list(...rows);
    assert.deepEqual(
      shown().map((t: any) => [t.id, t.name, t.createdAt, t.updatedAt, t.cwd]),
      [['claude:old', 'My chat', 1, 90, '/w/beta']],
    );
  }
});

test('the chat stays listed after Claude Code deleted the first transcript, at a launch and in the archive', async () => {
  const row = { id: 'claude:old', name: 'My chat', preview: '', cwd: '/w/beta', createdAt: 1, updatedAt: 5, owner: 'claude' };
  S.useStore.setState(snap.seedThreads({ version: 1, rows: [row] }, () => false)! as any);
  await list(copy);
  assert.deepEqual(
    shown().map((t: any) => [t.id, t.updatedAt]),
    [['claude:old', 90]],
  );
  // with no row left from the last run, the copy's words stand for the chat's
  S.useStore.setState({ threads: {}, threadOrder: [] } as any);
  await list(copy);
  assert.deepEqual(
    shown().map((t: any) => [t.id, t.name]),
    [['claude:old', 'Copied']],
  );
  S.useStore.setState({ threads: {}, threadOrder: [], claudeArchived: { 'claude:old': 1 } } as any);
  await list(copy);
  assert.deepEqual(shown(), []);
  assert.ok(archivedClaudeThreads().some((t) => t.id === 'claude:old'));
});

test("only a moved Claude Code chat's own later sessions are joined to its row", async () => {
  // moved twice; a Codex chat that came to Claude Code and moved has Codex's row; a fork of a moved chat has one session
  recorded({
    'claude:old': [seg('claude', 'claude:old'), seg('claude', 'claude:copy'), seg('claude', 'claude:third'), seg('codex', 'x9')],
    x1: [seg('codex', 'x1'), seg('claude', 'claude:came')],
    'claude:fork': [seg('claude', 'claude:fork')],
  });
  await list({ ...copy, sessionId: 'third', lastModified: 99_000 }, copy, { ...copy, sessionId: 'came' }, { ...copy, sessionId: 'fork' });
  assert.deepEqual(
    shown().map((t: any) => [t.id, t.updatedAt]),
    [
      ['claude:old', 99],
      ['claude:fork', 90],
    ],
  );
  assert.equal(st().threads.x1, undefined);
});
