// The sidebar keeps its layout from the app's first frame: the rows of Bots and MoMo are in it, so a press on a row or
// button under them in the first half second lands where it was aimed (#6691).
import type { ElectronApplication } from '@playwright/test';
import { test, expect } from './fixtures/app';

const BUTTON = '[aria-label="Add new project"]';

/** Main answers these late, as it does while it is still busy starting (measured there: 0.3 to 0.5 seconds). */
const answerLate = (app: ElectronApplication, channels: string[], ms: number) =>
  app.evaluate(
    ({ ipcMain }, late) => {
      for (const channel of late.channels) {
        const real = (ipcMain as any)._invokeHandlers.get(channel);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (...args) => {
          await new Promise((resolve) => setTimeout(resolve, late.ms));
          return real(...args);
        });
      }
    },
    { channels, ms },
  );

test.describe('the first frame of the sidebar', () => {
  test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1' } });

  test('Bots and MoMo are in it, and nothing under them moves when main answers', async ({ page, harness }) => {
    const sidebar = page.getByRole('complementary');
    // main has registered what it answers by then
    await expect(sidebar.locator(BUTTON)).toBeVisible();
    await answerLate(harness.app, ['momo:access', 'molly:state'], 500);
    // every place the button has, from before the app draws anything. Not by animation frames: a window that is not
    // painted yet, as on a runner, has none, and the places it had until then would be missed
    await page.addInitScript((selector) => {
      const places: number[] = ((window as any).__places = []);
      setInterval(() => {
        const top = document.querySelector(selector)?.getBoundingClientRect().top;
        if (top !== undefined && places.at(-1) !== Math.round(top)) places.push(Math.round(top));
      }, 4);
    }, BUTTON);
    await page.reload();

    await expect(sidebar.getByRole('button', { name: 'Bots', exact: true })).toBeVisible();
    await expect(sidebar.locator('.momo-row')).toBeVisible();
    await expect(sidebar.locator(BUTTON)).toBeVisible();
    // both answers are in by then
    await page.waitForFunction(() => performance.now() > 3000);
    expect(await page.evaluate(() => (window as any).__places)).toHaveLength(1);
  });
});
