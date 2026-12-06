// The conversation rail in a narrow pane keeps its 16px inset instead of hugging the sidebar's border, and its marks
// grow to the narrow full length without reaching the transcript. Exercises 'src/styles/app/thread.css'.
import { test, expect } from './fixtures/app';

const CHAT = 'rail in a narrow pane';
const TURNS = 6;

test.use({
  harnesses: 'codex',
  env: {
    FAKE_CODEX_THREADS: JSON.stringify([
      {
        id: '019c0000-0000-7000-8000-0000000000f1',
        name: CHAT,
        turns: Array.from({ length: TURNS }, (_, n) => ({
          text: `request ${n}`,
          items: [
            { type: 'userMessage', id: `u${n}`, content: [{ type: 'text', text: `request ${n}` }] },
            { type: 'agentMessage', id: `a${n}`, text: `reply ${n} ${'with some words '.repeat(20)}`, phase: null },
          ],
        })),
      },
    ]),
  },
});

/**
 * The rail, its first mark's drawn line, the transcript column and the leftmost transcript control (a message's actions,
 * which reach left of the column), relative to the conversation pane's left edge.
 */
const geometry = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main') ?? document;
    const wrap = main.querySelector('.thread-scroll-wrap')!.getBoundingClientRect();
    const rail = main.querySelector('.turn-navigation')!.getBoundingClientRect();
    const lines = [...main.querySelectorAll('.turn-navigation-marker-line')].map((l) => l.getBoundingClientRect());
    const column = main.querySelector('.thread-column')!.getBoundingClientRect();
    const controls = [...main.querySelectorAll('.thread-column .message-actions, .thread-column .fold-more')].map(
      (c) => c.getBoundingClientRect().left,
    );
    return {
      pane: wrap.width,
      railLeft: rail.left - wrap.left,
      railRight: rail.right - wrap.left,
      lineLeft: lines[0].left - wrap.left,
      widest: Math.max(...lines.map((l) => l.width)),
      columnLeft: column.left - wrap.left,
      controlLeft: controls.length ? Math.min(...controls) - wrap.left : null,
    };
  });

test('the rail keeps its inset in a narrow pane and its marks stay clear of the transcript', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.getByRole('complementary').getByText(CHAT, { exact: true }).click();
  const rail = page.getByRole('main').locator('.turn-navigation');
  await expect(rail.locator('.turn-navigation-mark')).toHaveCount(TURNS, { timeout: 30_000 });

  // A pane at most 480px wide: the window narrows until the sidebar leaves the conversation 460px.
  const sidebar = await page.evaluate(
    () => document.querySelector('main')!.querySelector('.thread-scroll-wrap')!.getBoundingClientRect().left,
  );
  await page.setViewportSize({ width: Math.round(sidebar) + 460, height: 682 });
  await expect.poll(async () => (await geometry(page)).pane).toBeLessThanOrEqual(480);

  const rest = await geometry(page);
  await info.attach('narrow-rail-at-rest.png', { body: await page.screenshot(), contentType: 'image/png' });
  // Before the fix the rail sat 4px from the pane's edge, against the sidebar's border.
  expect(rest.railLeft).toBe(12);
  expect(rest.lineLeft).toBe(12);
  expect(rest.widest).toBeCloseTo(6, 0);

  await rail.locator('.turn-navigation-mark').first().hover();
  await expect.poll(async () => Math.round((await geometry(page)).widest)).toBe(20);
  const hovered = await geometry(page);
  await info.attach('narrow-rail-hovered.png', { body: await page.screenshot(), contentType: 'image/png' });
  expect(hovered.lineLeft + hovered.widest).toBeLessThan(hovered.columnLeft);
  // The marks' click targets end before the transcript's controls, so clicking a message's copy button never jumps.
  expect(hovered.controlLeft).not.toBeNull();
  expect(hovered.controlLeft!).toBeLessThan(hovered.columnLeft);
  expect(hovered.railRight).toBeLessThan(hovered.controlLeft!);
});
