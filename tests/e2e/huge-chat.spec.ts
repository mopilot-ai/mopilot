// A Claude chat whose record is hundreds of MB, opened as a paired phone and from the sidebar: both show its last turns and those before its
// compaction, and the app goes on. Such a chat ended the app when a phone opened it (its whole record was read, in the app's own memory).
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

const SCREENS = '66446644-1111-4222-8333-444444444444';
const NOTES = '66446644-1111-4222-8333-555555555555';
/** Past the largest record read as it is (256 MB, electron/platform/claudeTranscriptRead.cjs). */
const RECORD_MB = 300;
const MB = 'A'.repeat(1024 * 1024);

/** Writes the transcript of `session`, a chat called `title`, a line at a time in the CLI's shape. */
function transcript(folder: string, cwd: string, session: string, title: string) {
  const out = fs.openSync(path.join(folder, `${session}.jsonl`), 'w');
  let n = 0;
  let parent: string | null = null;
  const uuidOf = (k: number) => `${session.slice(0, 24)}${String(k).padStart(12, '0')}`;
  const write = (record: object) => fs.writeSync(out, `${JSON.stringify(record)}\n`);
  write({ type: 'custom-title', sessionId: session, customTitle: title });
  const line = (type: string, extra: object, links: object = { parentUuid: parent }) => {
    const uuid = uuidOf(++n);
    const timestamp = new Date(Date.now() - 3_600_000 + n * 1000).toISOString();
    write({ sessionId: session, cwd, isSidechain: false, type, uuid, timestamp, ...links, ...extra });
    parent = uuid;
  };
  const says = (content: object[], extra = {}) => line('assistant', { message: { id: `msg-${n}`, role: 'assistant', content, ...extra } });
  const user = (content: string | object[], extra = {}) => line('user', { message: { role: 'user', content }, ...extra });
  return {
    line,
    user,
    reply: (text: string) => says([{ type: 'text', text }], { stop_reason: 'end_turn' }),
    /** A tool call that answers with a picture of 1 MB. */
    screen: (id: string) => {
      says([{ type: 'tool_use', id, name: 'Read', input: { file_path: '/shot.png' } }]);
      const source = { type: 'base64', media_type: 'image/png', data: MB };
      user([{ type: 'tool_result', tool_use_id: id, content: [{ type: 'image', source }] }]);
    },
    /** A compaction that keeps the last message before it, as Claude Code writes one. */
    compact: (summary: string) => {
      const [kept, anchorUuid] = [parent, uuidOf(n + 2)];
      const compactMetadata = {
        trigger: 'auto',
        preTokens: 1200,
        preservedSegment: { headUuid: kept, anchorUuid, tailUuid: kept },
        preservedMessages: { anchorUuid, uuids: [kept], allUuids: [kept] },
      };
      const boundary = { subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata };
      line('system', boundary, { parentUuid: null, logicalParentUuid: kept });
      user(summary, { isCompactSummary: true });
    },
    done: () => fs.closeSync(out),
  };
}

test.use({
  harnesses: 'claude',
  mainRequire: [path.join(__dirname, 'fixtures', 'remote-service-hook.cjs')],
  seed: {
    files: ({ home, claudeHome }) => {
      const cwd = path.join(home, 'huge-chat');
      const folder = path.join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
      fs.mkdirSync(cwd, { recursive: true });
      fs.mkdirSync(folder, { recursive: true });
      // weeks of screenshots
      const screens = transcript(folder, cwd, SCREENS, 'Huge chat');
      for (let i = 0; i < RECORD_MB; i++) {
        screens.user(`Look at screen ${i}`);
        screens.screen(`toolu_${i}`);
        screens.reply(`Screen ${i} is fine`);
      }
      screens.user('Question before the compaction');
      // a request Claude Code tried again: a line between the question and its answer, which the way back goes through
      screens.line('system', { subtype: 'api_error', level: 'error', retryAttempt: 1, maxRetries: 10 });
      screens.reply('Answer before the compaction');
      screens.compact('Summary of the chat so far');
      screens.user('Latest question');
      screens.reply('Latest answer');
      screens.done();
      // a chat whose record is mostly what no reader shows
      const notes = transcript(folder, cwd, NOTES, 'Cut chat');
      notes.user('Question at the start');
      notes.reply('Answer at the start');
      for (let i = 0; i < RECORD_MB; i++) notes.line('attachment', { attachment: { type: 'note', content: MB } });
      notes.user('Question near the end');
      notes.reply('Answer near the end');
      notes.done();
    },
  },
});

test('a chat with a huge record opens on a phone and on the Mac', async ({ page, harness }) => {
  const row = (name: string) => page.getByRole('complementary').getByRole('button', { name, exact: true }).first();
  await expect(row('Huge chat')).toBeVisible({ timeout: 20_000 });

  const followed = await harness.app.evaluate(async (_electron, chatId) => {
    const client = { kind: 'phone', pairId: 'phone-e2e', follows: new Set<string>() };
    const started = Date.now();
    const snapshot = await (globalThis as any).__remoteService.call(client, 'chat.follow', { chatId, items: 30 });
    return { text: JSON.stringify(snapshot), ms: Date.now() - started };
  }, `claude:${SCREENS}`);
  console.log(`a phone opened a chat of ${RECORD_MB} MB in ${followed.ms} ms`);
  for (const text of ['Question before the compaction', 'Answer before the compaction', 'Latest question', 'Latest answer'])
    expect(followed.text).toContain(text);

  const main = page.getByRole('main');
  await row('Huge chat').click();
  await expect(main.getByText('Latest answer', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByText('Question before the compaction', { exact: true })).toBeVisible();

  // where the chat shown is not all of it, its top says so
  await row('Cut chat').click();
  await expect(main.getByText('Answer near the end', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByText('Question near the end', { exact: true })).toBeVisible();
  await expect(main.getByText("Earlier messages aren't shown. This chat is too large to load whole.")).toBeVisible();
  await expect(main.getByText('Question at the start', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('cut-chat.png') });

  // the reading thread did it: none was lost, and main did not read in its place
  const ignored = await harness.app.evaluate(
    (_e, file) =>
      (process as any).mainModule
        ?.require(file)
        .recentIgnored()
        .map((e: any) => `${e.context}: ${e.message}`),
    path.resolve('electron/ignored.cjs'),
  );
  expect(ignored.filter((note: string) => note.startsWith('read a Claude Code chat in the worker'))).toEqual([]);
});
