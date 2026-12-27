// The Bots page's bar in the window's title band: the bot, its tabs and New chat share one row with the window's own buttons.
import { test, expect } from './fixtures/app';

for (const fontSize of [14, 24]) {
  test.describe(`bot bar in the title band at font ${fontSize}`, () => {
    test.use({
      harnesses: 'codex',
      env: { MOPILOT_FLAGS: 'molly=1' },
      seed: { uiState: { prefs: { fontSize, zoomLevel: 0 } } },
    });

    test('one row beside the side pane button at the narrowest window', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1024, height: 682 });
      // the sidebar's one Bots row opens the page on the first bot; the page's own nav lists each bot
      await page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true }).click();
      await expect(
        page.locator('.page-nav-column .sidebar-section[aria-label="Bots"]').getByRole('button', { name: /Molly/ }),
      ).toBeVisible();
      const band = page.locator('.titlebar .tb-page');
      const tabs = band.getByRole('navigation', { name: 'Bot' });
      await expect(tabs).toBeVisible();
      await expect(band.getByRole('heading', { name: 'Molly' })).toBeVisible();
      // the bar is the band's alone: no second one on the page below it
      await expect(page.getByRole('navigation', { name: 'Bot' })).toHaveCount(1);
      // the chats' own sidebar slides away for a moment: the picture shows the page at rest
      await expect(page.locator('.sidebar')).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath(`molly-title-band-font${fontSize}.png`) });

      const titlebar = (await page.locator('.titlebar').boundingBox())!;
      const right = (await page.locator('.titlebar-right').boundingBox())!;
      const pills = (await tabs.boundingBox())!;
      const pen = (await band.getByRole('button', { name: 'New chat' }).boundingBox())!;
      // the bot's name and its tabs fit the band's height, at the largest font too
      const heading = band.getByRole('heading', { name: 'Molly' });
      const name = (await heading.boundingBox())!;
      const line = (await heading.locator('..').boundingBox())!;
      for (const box of [pills, name, line]) {
        expect(box.y).toBeGreaterThanOrEqual(titlebar.y);
        expect(box.y + box.height).toBeLessThanOrEqual(titlebar.y + titlebar.height);
      }
      // the purpose follows the name on that one line; left with room for less than a few words it wraps below the line,
      // which the line clips (bots.module.css): never half a line in the band
      const purpose = (await band.getByText('Your coding work, delegated.').boundingBox())!;
      const onTheLine = purpose.y + purpose.height <= titlebar.y + titlebar.height;
      const clippedAway = purpose.y >= line.y + line.height - 1;
      expect(onTheLine || clippedAway).toBe(true);
      if (fontSize === 14) expect(onTheLine).toBe(true);
      // New chat on the same line as the side pane button, and left of it
      expect(Math.abs(pen.y + pen.height / 2 - (right.y + right.height / 2))).toBeLessThanOrEqual(2);
      expect(pen.x + pen.width).toBeLessThanOrEqual(right.x);

      // the band's drag region does not swallow the bar's clicks
      await tabs.getByRole('button', { name: 'Items' }).click();
      await expect(tabs.getByRole('button', { name: 'Items' })).toHaveAttribute('aria-selected', 'true');
      await tabs.getByRole('button', { name: 'Chat', exact: true }).click();
      await expect(tabs.getByRole('button', { name: 'Chat', exact: true })).toHaveAttribute('aria-selected', 'true');
    });
  });
}
