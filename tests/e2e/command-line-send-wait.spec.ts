// `mopilot chat send --wait` against the real app (the user presses Install first: nothing listens before): the command is allowed in MoPilot's dialog, answers with the reply once the turn ends, and fails, without a partial reply, when the user stops the turn.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { test, expect } from './fixtures/app';
import { claudeProject, send, transcript } from './fixtures/linkedFamily';

// the peer check and the private socket this drives are the macOS ones
test.skip(process.platform !== 'darwin', 'drives the command line over its macOS socket');
test.use({ harnesses: 'claude', env: { MOPILOT_FLAGS: 'cli.enabled=1' } });

const BIN = path.resolve(__dirname, '../../host/bin/mopilot.mjs');

test('chat send --wait answers with the reply, and a stopped turn is an error', async ({ harness }, testInfo) => {
  const { page } = harness;
  await claudeProject(page, harness, 'cli-wait');
  await send(page, 'plan the migration');
  await expect(transcript(page).getByText('fake-claude: plan the migration', { exact: true })).toBeVisible();

  // the user's own Allow in MoPilot's dialog; every other dialog stays the app's
  await harness.app.evaluate(({ dialog }) => {
    const real = dialog.showMessageBox.bind(dialog) as (...args: any[]) => Promise<any>;
    dialog.showMessageBox = (async (...args: any[]) =>
      args.at(-1)?.message === 'Allow a command line to control MoPilot?' ? { response: 1, checkboxChecked: false } : real(...args)) as any;
  });
  // what Settings → General's Install does
  await page.evaluate(() => (window as any).native.cli.install());
  const endpoint = path.join(harness.dir, 'userData', 'cli', 'endpoint.json');
  await expect.poll(() => fs.existsSync(endpoint), { timeout: 30_000 }).toBe(true);
  const mopilot = (...args: string[]) =>
    new Promise<{ code: number; out: any }>((resolve) => {
      execFile(
        process.execPath,
        [BIN, ...args, '--json'],
        { env: { ...process.env, MOPILOT_CLI_ENDPOINT: endpoint }, timeout: 60_000 },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), out: JSON.parse(stdout || JSON.stringify({ stderr })) }),
      );
    });

  const listed = await mopilot('chat', 'list');
  expect(listed.code, JSON.stringify(listed.out)).toBe(0);
  const chat: string = listed.out.result.chats[0].id;

  const answered = await mopilot('chat', 'send', chat, '--wait', 'now the rollback');
  expect(answered.code, JSON.stringify(answered.out)).toBe(0);
  // the fake agent echoes what it was sent, and a message from the command line carries its mark
  expect(answered.out.result.reply).toBe('fake-claude: now the rollback\n\n[Sent from the command line]');
  await expect(transcript(page).getByText('fake-claude: now the rollback').first()).toBeVisible();

  // a turn that waits until it is stopped: the command gets no reply out of what had streamed
  const waiting = mopilot('chat', 'send', chat, '--wait', 'SLOW rollout');
  await expect(transcript(page).getByText('fake-claude: SLOW rollout').first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath('waiting-on-turn.png') });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  const stopped = await waiting;
  expect(stopped.code, JSON.stringify(stopped.out)).toBe(1);
  expect(stopped.out.error.code).toBe('turn_not_finished');
  expect(stopped.out.result).toBeUndefined();
});
