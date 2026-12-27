// A compacted Claude chat opened from the sidebar still shows what came before its compaction, then the divider and what followed; a
// message typed there while Claude worked is part of the turn it came in, on screen and in a fork from that turn.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

test.use({
  harnesses: 'claude',
  seed: {
    files: ({ home, claudeHome }) => {
      const sessionId = '24112411-1111-4222-8333-444444444444';
      const cwd = path.join(home, 'compacted-chat');
      const folder = path.join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
      fs.mkdirSync(cwd, { recursive: true });
      fs.mkdirSync(folder, { recursive: true });
      const at = new Date().toISOString();
      const base = { sessionId, cwd, isSidechain: false, timestamp: at };
      const user = (uuid: string, parentUuid: string | null, text: string, extra = {}) => ({
        ...base,
        type: 'user',
        uuid,
        parentUuid,
        message: { role: 'user', content: text },
        ...extra,
      });
      const reply = (uuid: string, parentUuid: string, text: string) => ({
        ...base,
        type: 'assistant',
        uuid,
        parentUuid,
        message: { id: `msg-${uuid}`, role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' },
      });
      const records = [
        { type: 'custom-title', sessionId, customTitle: 'Compacted chat' },
        user('c0000000-0000-4000-8000-000000000008', null, 'Read the old schema'),
        reply('c0000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-000000000008', 'The old schema has nine tables'),
        user('c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000009', 'Plan the migration'),
        reply('c0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'The plan has three steps'),
        {
          ...base,
          type: 'system',
          subtype: 'compact_boundary',
          uuid: 'c0000000-0000-4000-8000-000000000003',
          parentUuid: null,
          logicalParentUuid: 'c0000000-0000-4000-8000-000000000002',
          content: 'Conversation compacted',
          // Claude Code keeps the last messages before a compaction, and gives them again after its summary
          compactMetadata: {
            trigger: 'manual',
            preTokens: 1200,
            preservedSegment: {
              headUuid: 'c0000000-0000-4000-8000-000000000001',
              anchorUuid: 'c0000000-0000-4000-8000-000000000004',
              tailUuid: 'c0000000-0000-4000-8000-000000000002',
            },
            preservedMessages: {
              anchorUuid: 'c0000000-0000-4000-8000-000000000004',
              uuids: ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'],
              allUuids: ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'],
            },
          },
        },
        user('c0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000003', 'Summary of the migration plan', {
          isCompactSummary: true,
        }),
        // Claude Code writes the user's /compact after the summary it asked for
        user('c0000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-000000000004', '/compact'),
        user('c0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000007', 'Now run step one'),
        reply('c0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000005', 'Step one is done'),
      ];
      fs.writeFileSync(path.join(folder, `${sessionId}.jsonl`), records.map((r) => JSON.stringify(r)).join('\n') + '\n');

      // a chat in which the user typed while a tool ran, compacted later
      const id = (n: number) => `d0000000-0000-4000-8000-00000000000${n}`;
      const other = { ...base, sessionId: '24112411-1111-4222-8333-555555555555' };
      const typed = [
        { type: 'custom-title', sessionId: other.sessionId, customTitle: 'Typed while working' },
        { ...user(id(1), null, 'Build the importer'), ...other },
        {
          ...reply(id(2), id(1), ''),
          ...other,
          message: {
            id: 'msg-tool',
            role: 'assistant',
            content: [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'make importer' } }],
            stop_reason: 'tool_use',
          },
        },
        {
          ...user(id(3), id(2), ''),
          ...other,
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'built' }] },
        },
        { type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', commandUuid: id(9), sessionId: other.sessionId },
        {
          ...other,
          type: 'attachment',
          uuid: id(4),
          parentUuid: id(3),
          attachment: { type: 'queued_command', prompt: 'Name it intake', source_uuid: id(9), commandMode: 'prompt' },
        },
        { ...reply(id(5), id(4), 'The importer is called intake'), ...other },
        {
          ...other,
          type: 'system',
          subtype: 'compact_boundary',
          uuid: id(6),
          parentUuid: null,
          logicalParentUuid: id(5),
          content: 'Conversation compacted',
          compactMetadata: { trigger: 'auto', preTokens: 1200 },
        },
        { ...user(id(7), id(6), 'Summary of the importer', { isCompactSummary: true }), ...other },
        { ...user(id(8), id(7), 'Now test it'), ...other },
        { ...reply('d0000000-0000-4000-8000-000000000010', id(8), 'The tests pass'), ...other },
      ];
      fs.writeFileSync(path.join(folder, `${other.sessionId}.jsonl`), typed.map((r) => JSON.stringify(r)).join('\n') + '\n');
    },
  },
});

test('opening a compacted chat shows its conversation from before the compaction', async ({ page, harness }) => {
  await page.getByRole('complementary').getByRole('button', { name: 'Compacted chat', exact: true }).first().click();
  const main = page.getByRole('main');
  await expect(main.getByText('Now run step one', { exact: true })).toBeVisible();
  await expect(main.getByText('Step one is done', { exact: true })).toBeVisible();
  await expect(main.getByText('Plan the migration', { exact: true })).toBeVisible();
  // what the compaction did not keep is there too, once, above what it kept
  await expect(main.getByText('Read the old schema', { exact: true })).toHaveCount(1);
  await expect(main.getByText('The old schema has nine tables', { exact: true })).toBeVisible();
  const said = ['Read the old schema', 'Plan the migration', 'The plan has three steps', 'Context compacted', 'Now run step one'];
  const places = await Promise.all(said.map(async (text) => (await main.getByText(text).first().boundingBox())!.y));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  // the reply before the compaction is still that turn's answer: in view, with the divider under it and nothing to unfold
  await expect(main.getByText('The plan has three steps', { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Worked for/ })).toHaveCount(0);
  // the user's own /compact: its divider says so, and it is the only divider
  await expect(main.locator('.divider-label')).toHaveCount(1);
  await expect(main.locator('.divider-label')).toHaveText(/^\s*Context compacted/);
  await expect(main.getByText('/compact', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('compacted-chat.png') });
  // the read was the turns worker's: a worker that can't load the core under Electron leaves this note, and main reads for it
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

test('a message typed while Claude worked shows from before a compaction, and a fork from its turn holds it and the reply', async ({
  page,
}) => {
  await page.getByRole('complementary').getByRole('button', { name: 'Typed while working', exact: true }).first().click();
  const main = page.getByRole('main');
  await expect(main.getByText('The tests pass', { exact: true })).toBeVisible();
  await expect(main.getByText('Name it intake', { exact: true })).toHaveCount(1);
  await main.getByText('The importer is called intake', { exact: true }).hover();
  await main.getByRole('button', { name: 'Fork chat from here' }).first().click();
  await expect(page.getByText('Forked into a new chat')).toBeVisible();
  await expect(main.getByText('Now test it', { exact: true })).toHaveCount(0);
  await expect(main.getByText('The importer is called intake', { exact: true })).toBeVisible();
  await expect(main.getByText('Name it intake', { exact: true })).toHaveCount(1);
});
