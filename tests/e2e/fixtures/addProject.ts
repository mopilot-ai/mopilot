// Adds a project from the sidebar in a spec that presses while the app may still be starting.
import { expect, type Page } from '@playwright/test';

/**
 * Presses Add new project and waits for the row of the folder the open dialog is told to answer with. While the app starts, rows
 * still come in above the button: moved between the press and its release, it gets no click, and Playwright, which looks at what
 * is under the pointer before the press only, reports none missing. So it is pressed again.
 */
export async function addProject(page: Page, name: string) {
  const row = page.locator('.project-row', { hasText: name }).first();
  await expect(async () => {
    if (!(await row.isVisible())) await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
    await expect(row).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}
