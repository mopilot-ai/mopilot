// MoMo's main chat after an app restart that never saw a first message (#2502), on fake Claude Code that, like the real CLI,
// refuses to resume a session with no transcript: a kept fresh session survives the restart on the same chat and starts fresh,
// and a chat whose session record is missing is replaced on reopen — never "No conversation found with session ID".
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { goToMomoView, momoChat, momoSetupDone, openMomo } from './fixtures/momo';

test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1', FAKE_CLAUDE_STRICT_RESUME: '1' }, seed: momoSetupDone });

async function openAndWaitState(page: Parameters<typeof openMomo>[0], userData: string) {
  await openMomo(page);
  await goToMomoView(page, 'Chat');
  await expect(momoChat(page).getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  const state = path.join(userData, 'momo', 'state.json');
  await expect.poll(() => fs.existsSync(state), { timeout: 15_000 }).toBe(true);
  return { state, mainChatId: JSON.parse(fs.readFileSync(state, 'utf8')).mainChatId as string };
}

test('a MoMo chat no message ever started keeps its chat after a restart and starts fresh on the next message', async ({
  page,
  harness,
}) => {
  test.setTimeout(240_000);
  const userData = harness.env.MOPILOT_USER_DATA ?? path.join(harness.dir, 'userData');
  const { state, mainChatId: before } = await openAndWaitState(page, userData);
  // restart: the chat and its kept fresh-session record survive; its session never started
  await harness.quit();
  await harness.relaunch();
  const next = harness.page;
  await openMomo(next);
  await goToMomoView(next, 'Chat');
  const chat = momoChat(next);
  await chat.getByRole('textbox', { name: 'Message', exact: true }).fill('plan my week please');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  // the message reached a CLI that started a fresh session, and no error card stands
  await expect
    .poll(
      () =>
        harness
          .claudeLog()
          .filter((e) => e.kind === 'in' && e.msg?.type === 'user')
          .map((e: any) => JSON.stringify(e.msg.message?.content))
          .some((t: string) => t.includes('plan my week please')),
      { timeout: 30_000 },
    )
    .toBe(true);
  // MoMo kept the same chat because its never-started session survived the restart
  expect(JSON.parse(fs.readFileSync(state, 'utf8')).mainChatId).toBe(before);
  await expect(chat.getByText(/No conversation found/)).toHaveCount(0);
  await expect(chat.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('a MoMo chat whose session record is missing after a restart is replaced, and the next message is answered', async ({
  page,
  harness,
}) => {
  test.setTimeout(240_000);
  const userData = harness.env.MOPILOT_USER_DATA ?? path.join(harness.dir, 'userData');
  const { state, mainChatId: before } = await openAndWaitState(page, userData);
  const freshFile = path.join(userData, 'claude-fresh-sessions.json');
  expect(fs.existsSync(freshFile)).toBe(true);
  // restart without the kept fresh-session record: the harness holds no session and no transcript exists
  await harness.quit();
  fs.rmSync(freshFile, { force: true });
  await harness.relaunch();
  const next = harness.page;
  await openMomo(next);
  await goToMomoView(next, 'Chat');
  const chat = momoChat(next);
  await chat.getByRole('textbox', { name: 'Message', exact: true }).fill('plan my week please');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  // the message reached a CLI that started a session, and no error card stands
  await expect
    .poll(
      () =>
        harness
          .claudeLog()
          .filter((e) => e.kind === 'in' && e.msg?.type === 'user')
          .map((e: any) => JSON.stringify(e.msg.message?.content))
          .some((t: string) => t.includes('plan my week please')),
      { timeout: 30_000 },
    )
    .toBe(true);
  // MoMo is on a new chat: the old one's session was genuinely gone
  expect(JSON.parse(fs.readFileSync(state, 'utf8')).mainChatId).not.toBe(before);
  await expect(chat.getByText(/No conversation found/)).toHaveCount(0);
  await expect(chat.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});
