// Bug bash, transcript: the edited-files, compaction, artifact and visualization cards of a saved chat, and a scheduled task's card.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { sent, stand } from './fixtures/standIpc';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const ARTIFACT = 'https://claude.ai/code/artifact/11111111-2222-4333-8444-555555555555';
const FILES = Array.from({ length: 22 }, (_, i) => `part-${String(i + 1).padStart(2, '0')}.txt`);

/** One saved Claude Code chat: a compaction, a turn that wrote 22 files, a published artifact and a visualization. */
function savedChat({ home, claudeHome }: { home: string; claudeHome: string }) {
  const sessionId = '26122612-1111-4222-8333-444444444444';
  const cwd = path.join(home, 'card-chat');
  const folder = path.join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  const chart = path.join(cwd, 'chart.html');
  fs.writeFileSync(chart, '<!doctype html><p>chart body</p>');
  const at = new Date().toISOString();
  const records: object[] = [{ type: 'custom-title', sessionId, customTitle: 'Card chat' }];
  let parent: string | null = null;
  let n = 0;
  const push = (type: 'user' | 'assistant' | 'system', fields: object) => {
    const uuid = `d0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    records.push({ sessionId, cwd, isSidechain: false, timestamp: at, type, uuid, parentUuid: parent, ...fields });
    parent = uuid;
  };
  const user = (content: unknown, extra = {}) => push('user', { message: { role: 'user', content }, ...extra });
  const reply = (content: object[], stop = 'end_turn') =>
    push('assistant', { message: { id: `msg-${n + 1}`, role: 'assistant', content, stop_reason: stop } });
  const text = (t: string) => ({ type: 'text', text: t });
  const tool = (id: string, name: string, input: object, result: string, toolUseResult?: object) => {
    reply([{ type: 'tool_use', id, name, input }], 'tool_use');
    user([{ type: 'tool_result', tool_use_id: id, content: result }], toolUseResult ? { toolUseResult } : {});
  };
  user('Plan the migration');
  reply([text('The plan has three steps')]);
  push('system', {
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    compactMetadata: { trigger: 'manual', preTokens: 1200 },
  });
  user('Summary of the migration plan', { isCompactSummary: true });
  user('Write the parts');
  for (const name of FILES) {
    const file = path.join(cwd, name);
    fs.writeFileSync(file, `${name}\n`);
    tool(`toolu_${name}`, 'Write', { file_path: file, content: `${name}\n` }, 'File created successfully', {
      type: 'create',
      filePath: file,
      content: `${name}\n`,
    });
  }
  tool('toolu_artifact', 'Artifact', { file_path: chart, title: 'Sales page' }, `Created a new Artifact at ${ARTIFACT}`);
  reply([text(`All written.\n\n\uE200visualize\uE202${JSON.stringify({ path: chart, title: 'Sales chart' })}\uE201`)]);
  fs.writeFileSync(path.join(folder, `${sessionId}.jsonl`), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

test.describe('a saved chat', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME, files: savedChat } });

  test('its cards: compaction summary, edited files, artifact, visualization', async ({ page, harness }) => {
    await page.getByRole('complementary').getByRole('button', { name: 'Card chat', exact: true }).first().click();
    const main = page.getByRole('main');

    await test.step('compaction summary shows and hides', async () => {
      await main.getByRole('button', { name: 'View summary' }).click();
      await expect(main.getByText('Summary of the migration plan')).toBeVisible();
      await main.getByRole('button', { name: 'Hide summary' }).click();
      await expect(main.getByText('Summary of the migration plan')).toHaveCount(0);
    });

    await test.step('artifact card opens the page and copies its link', async () => {
      const opened = await captureExternal(harness);
      const artifact = main.locator('section', { hasText: 'Sales page' });
      await artifact.getByRole('button', { name: 'Copy link' }).click();
      await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(ARTIFACT);
      await harness.app.evaluate(({ session, net }) => {
        session
          .fromPartition('persist:browser')
          .protocol.handle('https', (req) =>
            new URL(req.url).hostname === 'claude.ai'
              ? new Response('<!doctype html><title>Sales page</title>', { headers: { 'content-type': 'text/html' } })
              : net.fetch(req, { bypassCustomProtocolHandlers: true }),
          );
      });
      const open = artifact.getByRole('button', { name: 'Open', exact: true });
      // a modified click goes to the system browser, a plain one to the browser pane
      await open.click({ modifiers: ['ControlOrMeta'] });
      await expect.poll(opened).toContain(ARTIFACT);
      await open.click();
      await expect(page.locator('.artifact-pane')).toBeVisible();
    });

    await test.step('visualization grows, shrinks and has its file menu', async () => {
      const chart = main.locator('.md-visualization');
      await chart.getByRole('button', { name: 'Expand' }).click();
      await expect(chart).toHaveClass(/expanded/);
      await chart.getByRole('button', { name: 'Collapse' }).click();
      await expect(chart).not.toHaveClass(/expanded/);
      await chart.getByRole('button', { name: 'Open file' }).click({ button: 'right' });
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await stand(harness, { 'shell:openPath': null, 'shell:openIn': null });
      await chart.getByRole('button', { name: 'Open file' }).click();
      const openedFiles = async () =>
        JSON.stringify([...(await sent(harness, 'shell:openPath')), ...(await sent(harness, 'shell:openIn'))]);
      await expect.poll(openedFiles).toContain('chart.html');
    });

    const edited = main.locator('.edited-card');
    await test.step('edited files: more, pages, less', async () => {
      await edited.getByRole('button', { name: /^Show \d+ more files$/ }).click();
      await expect(edited).toContainText('part-20.txt');
      await edited.getByRole('button', { name: 'Next files' }).click();
      await expect(edited).toContainText('part-21.txt');
      await edited.getByRole('button', { name: 'Previous files' }).click();
      await expect(edited).toContainText('part-01.txt');
      await edited.getByRole('button', { name: 'Show less' }).first().click();
      await expect(edited).not.toContainText('part-20.txt');
    });

    await test.step('edited files: a row’s menu and View changes', async () => {
      await edited.getByText('part-01.txt').click({ button: 'right' });
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await edited.getByRole('button', { name: 'View changes', exact: true }).click();
      await expect(page.locator('.changes-pane')).toBeVisible();
    });
  });
});

test.describe('a scheduled task card', () => {
  test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

  test('Pause, Resume, Open the run, Open in Scheduled and Run now', async ({ page }) => {
    const send = async (text: string) => {
      await composer(page).fill(text);
      await composer(page).press('Enter');
    };
    await send(
      `MCPCU create_scheduled_task ${JSON.stringify({ name: 'Weekly report', prompt: 'Report what failed.', schedule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0' })}`,
    );
    const card = page.locator('.sched-call').first();
    // the card stays in view when the finished turn folds its work
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await card.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(card.locator('.sched-run-status')).toHaveText('Paused');
    await card.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(card.locator('.sched-run-status')).toHaveText('Active');
    const id = (await card.locator('.sched-call-title').getAttribute('id'))!.replace('sched-call-', '');
    await send(`MCPCU run_scheduled_task ${JSON.stringify({ id })}`);
    const prompt = page.getByRole('main').getByText('Report what failed.', { exact: true });
    const back = page.getByRole('button', { name: 'Back', exact: true });
    // the turn that ran it has ended and the list has stopped moving
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    const openRun = page.getByRole('button', { name: 'Open the run' });
    await openRun.click();
    await expect(prompt).toBeVisible();
    await expect(card).toHaveCount(0);
    await back.click();
    await card.getByRole('button', { name: 'Open in Scheduled' }).click();
    await expect(page.getByRole('main')).toContainText('Weekly report');
    await expect(composer(page)).toHaveCount(0);
    await back.click();
    await card.getByRole('button', { name: 'Run now' }).click();
    await expect(prompt).toBeVisible();
    await expect(card).toHaveCount(0);
  });
});
