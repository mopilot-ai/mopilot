// While a chat holds the screen MoPilot is a docked corner panel: a click under it moves the real window to another
// corner first, so the click reaches the app behind it (fake computer-use helper, real Electron window).
import { test, expect } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { remoteFlags } from './fixtures/flags';

const call = (name: string, args: object) => `CUCALL mcp__mopilot_computer__${name} ${JSON.stringify(args)}`;

test.use({ harnesses: 'claude', computerHelper: true, seed: { files: remoteFlags({ 'native.codex.enabled': false }) } });

test('a desktop click under the docked panel moves the panel aside', async ({ page, harness }) => {
  const helper = harness.helper!;
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const area = await harness.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  Object.assign(helper.size, { width: area.x + area.width, height: area.y + area.height });
  const point = { x: area.x + area.width - 100, y: area.y + 200 };

  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(
    [
      call('request_access', { apps: ['Notes'], reason: 'Click a button', screenControl: true }),
      call('screenshot', {}),
      call('left_click', { coordinate: [point.x, point.y] }),
      'CUSTEPS SLOW',
    ].join('\n'),
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const card = page.locator('.sage-approval');
  // pickScope reads the buttons as they are now: wait for the card first
  await expect(card).toHaveAttribute('data-kind', 'computerAccessSet');
  await pickScope(card, /^Allow in this chat/);

  await expect.poll(() => helper.log.filter((m) => m.method === 'input.click').length).toBe(1);
  await expect(page.locator('html')).toHaveClass(/\bdocked\b/);
  const bounds = await harness.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.isVisible() && w.isAlwaysOnTop())
      .map((w) => w.getBounds())
      .filter((b) => b.width >= 400 && b.width <= 520),
  );
  expect(bounds).toHaveLength(1);
  // the top-left corner, clear of the point
  expect(bounds[0].x).toBe(area.x + 12);
  expect(bounds[0].x + bounds[0].width).toBeLessThanOrEqual(point.x);
  await page.locator('button.send-btn.stop').click();
});
