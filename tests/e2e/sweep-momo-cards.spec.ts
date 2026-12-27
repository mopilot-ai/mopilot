// Bug bash 2026-12-26: MoMo's chat beside its details panel: the devices list, a recent run, the chat it opens, a routine's note card there and the way back, each with where it lands.
import { test, expect } from './fixtures/app';
import { tapIpc } from './fixtures/ipcTap';
import { momoChat, momoSetupDone, openMomo } from './fixtures/momo';
import { sizeViewport } from './fixtures/window';

const EARLIER = '019a0000-0000-7000-8000-0000000000e1';
const RUN = '019a0000-0000-7000-8000-0000000000e2';
const record = (id: string, notes: unknown[] = []) => ({
  schemaVersion: 2,
  id,
  segments: [{ kind: 'codex', nativeId: id, instance: null, provider: null, model: null, handoff: null, start: 0, count: null }],
  meta: {
    archived: null,
    pinned: false,
    unread: false,
    projectId: null,
    worktreeOf: null,
    account: null,
    config: null,
    goalHeld: null,
    notes,
    computerGrants: [],
    navigationBookmarks: [],
    forkOf: null,
    controllerPlan: null,
    activeAt: null,
    momo: 'previous',
    routineId: null,
    topicId: null,
    momoModel: null,
    authored: null,
  },
  updatedAt: 1760000000000,
});
const note = {
  id: 'routine-1-inbox-sweep',
  kind: 'routine',
  text: 'Two replies are due: Ana and Raj.',
  turnId: null,
  turn: Number.MAX_SAFE_INTEGER,
  at: 1760000000000,
  routine: { name: 'Inbox sweep', completed: false, chatId: RUN, reason: 'blocked' },
};

test.use({
  harnesses: 'codex',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: {
    threads: { [`${EARLIER}.v2`]: record(EARLIER, [note]), [`${RUN}.v2`]: record(RUN) },
    codexThreads: [
      { id: EARLIER, turns: ['the sweep ran'] },
      { id: RUN, turns: ['the run itself'] },
    ],
    ...momoSetupDone,
  },
});

test('the panel’s devices and runs, a routine note’s two links, and back to MoMo', async ({ page, harness }) => {
  test.setTimeout(150_000);
  const machine = (id: string, name: string) => ({ id, name, note: '', status: 'online', agents: [] });
  await tapIpc(harness, 'host:access', { value: true });
  await tapIpc(harness, 'host:machines', {
    value: { machines: [machine('a', 'Studio'), machine('b', 'Mac mini'), machine('c', 'Cloud box')], resolved: true },
  });
  const item = { id: 'run-1', kind: 'routine', title: 'Inbox sweep run', state: 'failed', chatId: EARLIER, startedAt: Date.now() };
  await tapIpc(harness, 'momoChat:activity:list', { value: { value: { items: [item] } } });
  await tapIpc(harness, 'momoChat:activity:watch', { value: { value: null } });
  await page.reload();
  await sizeViewport(page, harness, 1680, 900);
  await openMomo(page);
  const chat = momoChat(page);
  const panel = page.getByRole('region', { name: 'MoMo details' });
  await expect(chat.getByRole('button', { name: /^(Show|Hide) details$/ })).toBeVisible();
  const show = chat.getByRole('button', { name: 'Show details' });
  await expect(panel.or(show).first()).toBeVisible();
  if (await show.isVisible()) await show.click();

  await expect(panel.getByText('Cloud box')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Show more' }).click();
  await expect(panel.getByText('Cloud box')).toBeVisible();
  await panel.getByRole('button', { name: 'Show less' }).click();
  await expect(panel.getByText('Cloud box')).toHaveCount(0);

  const run = panel.getByRole('button', { name: /^Inbox sweep run/ });
  const card = chat.locator('[data-routine="Inbox sweep"]');
  const back = chat.getByRole('button', { name: 'Back to MoMo' });
  await run.click();
  await expect(card).toContainText('Two replies are due: Ana and Raj.');
  await card.locator('button.momo-routine-head').click();
  await expect(chat.getByText('the run itself').first()).toBeVisible();
  await expect(card).toHaveCount(0);
  await back.click();
  await expect(back).toHaveCount(0);
  await expect(chat.getByText('the run itself')).toHaveCount(0);

  await run.click();
  await card.getByRole('button', { name: 'Open Sources' }).click();
  await expect(page.locator('.settings-title')).toHaveText('MoMo');
  await expect(page.getByRole('heading', { name: 'Sources', level: 2 })).toBeVisible();
  await page.getByRole('button', { name: 'Back to app' }).click();
  await panel.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('.settings-title')).toHaveText('MoMo');
});
