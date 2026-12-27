// Bug bash, transcript: Edit goal, the old task list's Dismiss, and suggested tasks' Dismiss and Start all.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { goalCard, goalPill } from './fixtures/goal';
import { journal } from './fixtures/linkedFamily';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

test('a goal is edited from its card, and Codex is told the new one', async ({ page, harness }) => {
  const told = () => JSON.stringify(harness.codexLog().filter((e) => e.method === 'thread/goal/set'));
  await composer(page).fill('/goal SLOW watch the build');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(goalPill(page)).toBeVisible();
  const card = await goalCard(page);
  const objective = card.getByRole('textbox', { name: 'Goal objective' });

  await test.step('Cancel leaves the goal as it was', async () => {
    await card.getByRole('button', { name: 'Edit goal' }).click();
    await objective.fill('never sent');
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(objective).toHaveCount(0);
    expect(told()).not.toContain('never sent');
  });

  await test.step('Save sends the new objective', async () => {
    await card.getByRole('button', { name: 'Edit goal' }).click();
    await objective.fill('SLOW watch the tests');
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(told).toContain('SLOW watch the tests');
    // a new objective is a new goal, whose card may start closed: the pill opens it
    await expect(async () => expect(await goalCard(page)).toContainText('watch the tests', { timeout: 2000 })).toPass();
  });

  await test.step('Enter saves too', async () => {
    await card.getByRole('button', { name: 'Edit goal' }).click();
    await objective.fill('SLOW watch the release');
    await objective.press('Enter');
    await expect.poll(told).toContain('SLOW watch the release');
    await expect(goalPill(page)).toBeVisible();
  });
});

/** Types and sends in a chat with no child session, so nothing it could be steered into runs before it. */
const say = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await composer(page).press('Enter');
};

test('the task list from before the last message is dismissed', async ({ page }) => {
  const steps = [
    { content: 'Wait for the merge', status: 'in_progress' },
    { content: 'Build the package', status: 'pending' },
  ];
  const plan = page.getByRole('region', { name: 'Task list' });
  await say(page, `SLOW\nCUCALL update_task_list ${JSON.stringify({ items: steps })}`);
  await expect(plan.locator('.todo-step')).toHaveCount(2);
  await expect.poll(() => page.getByRole('main').innerText()).toContain('A list does not schedule execution');
  await composer(page).press('Escape');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await say(page, 'SLOW something else now');
  await plan.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(plan).toHaveCount(0);
});

test('suggested tasks: one is dismissed, Start all starts the others', async ({ page, harness }) => {
  const suggest = (title: string) =>
    `MCPCU start_session ${JSON.stringify({
      initiation: 'own_initiative',
      title,
      prompt: `Do the ${title} work and stop when the notes are written.`,
      background: 'The owner is tidying this folder; each piece is small and independent of the others, so they can run apart.',
    })}`;
  await say(page, ['Split the work', suggest('Audit alpha'), suggest('Audit beta'), suggest('Audit gamma')].join('\n'));
  const card = page.getByRole('group', { name: /suggested tasks?$/ });
  await expect(card).toHaveAccessibleName('3 suggested tasks');
  await card.getByRole('button', { name: 'Dismiss suggestion Audit beta' }).click();
  // the row stays on the card, saying it was dismissed, and offers nothing more
  const beta = card.locator('.suggest-row', { hasText: 'Audit beta' });
  await expect(beta).toHaveAttribute('data-state', 'dismissed');
  await expect(beta.getByRole('button', { name: /Start|Dismiss/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Start all', exact: true }).click();
  // this folder takes one writer at a time: one of the two left starts, the other says so and stays to be pressed
  const children = () => Object.values<any>(journal(harness).children ?? {}).map((c) => JSON.stringify(c));
  await expect(page.locator('.toast', { hasText: 'is still working in this folder' })).toBeVisible();
  await expect.poll(() => children().length).toBe(1);
  await expect(async () => {
    await card.getByRole('button', { name: 'Start', exact: true }).click({ timeout: 2_000 });
    await expect.poll(() => children().length, { timeout: 3_000 }).toBe(2);
  }).toPass({ timeout: 60_000 });
  expect(children().join()).not.toContain('Audit beta');
});
