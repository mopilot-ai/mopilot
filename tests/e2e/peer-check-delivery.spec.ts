// "Check delivery" on a note between chats: the app closed after it handed the note over and before it heard back, so nobody knows whether the other
// chat took it. The button finds it in that chat's own record (electron/session/peerReceipts.cjs), however much the chat has written since.
// e2e-runner: nightly
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Harness } from './fixtures/app';
import { ask, card, chat, codexLogin, home, journal, send, sidebar } from './fixtures/peerChats';

test.use({ harnesses: 'both', seed: codexLogin });

/** The record of the Claude Code chat that took the note `id`. */
function recordOf(h: Harness, id: string) {
  const root = path.join(h.env.CLAUDE_CONFIG_DIR, 'projects');
  const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.jsonl'));
  const took = files.map((f) => path.join(root, f)).filter((f) => fs.readFileSync(f, 'utf8').includes(`"uuid":"${id}"`));
  expect(took, 'one chat took the note').toHaveLength(1);
  return took[0];
}

/** Goes on with the chat of `file` for `count` long answers of 1 MB. */
function goOn(file: string, count: number) {
  const last = JSON.parse(fs.readFileSync(file, 'utf8').trimEnd().split('\n').at(-1)!);
  const text = 'word '.repeat(209_715);
  let parentUuid = last.uuid;
  for (let i = 0; i < count; i++) {
    const uuid = randomUUID();
    const message = { id: `msg_${i}`, role: 'assistant', content: [{ type: 'text', text }] };
    fs.appendFileSync(file, `${JSON.stringify({ ...last, type: 'assistant', uuid, parentUuid, message })}\n`);
    parentUuid = uuid;
  }
}

/** Quits as if the app had gone away right after it handed the note `id` over, and starts it again. */
async function restartBeforeTheAnswer(h: Harness, id: string, meanwhile = () => {}) {
  await h.quit();
  const file = path.join(h.dir, 'userData', 'peer-messages.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const note = saved.messages.find((m: any) => m.id === id);
  Object.assign(note, { delivery: 'submitting', targetTurnId: null });
  fs.writeFileSync(file, JSON.stringify(saved));
  meanwhile();
  await h.relaunch();
}

test('a note whose delivery nobody heard about is found in the chat that took it, also far back in a very long one', async ({
  harness,
}) => {
  test.setTimeout(180_000);
  await expect(home(harness.page)).toBeVisible();
  const reviewer = await chat(harness.page, harness, 'Claude Code', 'ready to review', 'Reviewer');
  await chat(harness.page, harness, 'Codex', 'drafting the plan', 'Planner');
  await send(harness.page, ask('Codex', 'ask', { id: reviewer, title: 'Reviewer' }, 'check-1', 'Please look at the plan'));
  const note = () => journal(harness).find((m) => m.targetChatId === reviewer && !m.replyTo);
  await expect.poll(() => [note()?.delivery, note()?.reply]).toEqual(['delivered', 'received']);
  const { id } = note();
  const file = recordOf(harness, id);

  // more than the app reads of a chat to show it (WHOLE_MAX in electron/platform/claudeTranscriptRead.cjs)
  for (const longer of [0, 300]) {
    await restartBeforeTheAnswer(harness, id, () => goOn(file, longer));
    await sidebar(harness.page).locator('.thread-row', { hasText: 'Planner' }).click();
    const out = card(harness.page, 'out', 'Reviewer');
    await expect(out.locator('.peer-badge.uncertain')).toHaveText('Delivery unknown');
    await out.getByRole('button', { name: 'Check delivery' }).click();
    await expect(out.locator('.peer-badge.delivered'), `${longer} MB later`).toHaveText('Delivered');
    await expect(out.getByRole('button', { name: 'Check delivery' })).toHaveCount(0);
    // the turn as the chat's own history names it, which is where the card leads
    expect(note()).toMatchObject({ delivery: 'delivered', targetTurnId: `h-${id}`, errorCode: null });
  }
});
