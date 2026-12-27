// The Plugins and Skills pages' smaller controls, on both tabs: each is pressed and its result asserted.
// e2e-covers: src/components/harness/codex/plugins/PluginCatalog.tsx src/components/harness/codex/plugins/PluginsNav.tsx
// e2e-covers: src/components/harness/codex/plugins/PluginPage.tsx src/components/harness/codex/SkillsCatalog.tsx src/components/harness/claude/Customize.tsx
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Dirs } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';

function personalSkill(d: Dirs) {
  const dir = path.join(d.claudeHome, 'skills', 'disk-skill');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: disk-skill\ndescription: from disk\n---\nDo it.');
}

test.use({ harnesses: 'both', seed: { files: personalSkill } });

test('the Codex catalog, its sidebar, the skills page and the Claude tabs answer every press', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await captureExternal(harness);
  const side = page.getByRole('complementary');
  const main = page.getByRole('main');
  const tab = (name: string) => page.locator('.ext-harness-tabs .segmented button', { hasText: name });
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await tab('Codex').click();
  // listed under Featured and under its category
  const row = main.getByRole('button', { name: 'Notes Helper', exact: true }).first();
  await expect(row).toBeVisible();

  await main.getByPlaceholder('Search plugins').fill('zz-none');
  await expect(row).toHaveCount(0);
  await main.getByPlaceholder('Search plugins').fill('');
  await expect(row).toBeVisible();
  await main.locator('.plugins-tools .icon-btn').first().click();
  await expect(row).toBeVisible();
  await main.getByRole('button', { name: 'Personal', exact: true }).click();
  await expect(main.getByRole('button', { name: 'Personal', exact: true })).toHaveClass(/on/);
  await main.getByRole('button', { name: 'Public', exact: true }).click();
  await expect(row).toBeVisible();
  await main.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add a marketplace' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // the plugin's own page: the row opens it, the breadcrumb goes back
  await row.click();
  await expect(main.getByRole('button', { name: 'Install', exact: true }).or(main.locator('.pd-btn.primary'))).toBeVisible();
  await main.locator('.crumb, .pd-crumb').getByText('Plugins').first().click();
  await expect(row).toBeVisible();
  // a category's title opens it alone; All plugins goes back
  await main
    .locator('.plugin-section-title', { has: page.locator('svg') })
    .first()
    .click();
  await main.getByRole('button', { name: '← All plugins' }).click();
  await expect(main.getByRole('button', { name: '← All plugins' })).toHaveCount(0);
  await main.locator('.plugins-tools .icon-btn').nth(1).click();
  await expect(page.locator('.settings-nav')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await tab('Codex').click();

  // the page's Install, then its menu; the sidebar lists it and opens it
  await row.click();
  await main.locator('.pd-btn.primary', { hasText: 'Install' }).click();
  await expect(main.locator('.pd-btn.primary', { hasText: 'Try now' })).toBeVisible();
  await main.getByRole('button', { name: 'Plugin actions' }).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await side.getByRole('button', { name: 'Plugins', exact: true }).click();
  await expect(row).toBeVisible();
  await side.getByRole('button', { name: 'Notes Helper' }).click();
  await expect(main.getByRole('heading', { name: 'Notes Helper' })).toBeVisible();
  await side.getByRole('button', { name: 'Plugins', exact: true }).click();
  await row.getByRole('button', { name: 'Plugin actions' }).click();
  await page.getByRole('menuitem', { name: 'Details' }).click();
  await main.locator('.pd-btn.primary', { hasText: 'Try now' }).click();
  // the mention goes in as an attachment of the new chat
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await expect(main.getByText('Notes Helper').first()).toBeVisible();

  // Skills
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await side.getByRole('button', { name: 'Skills' }).click();
  await tab('Codex').click();
  const search = main.getByPlaceholder('Search skills');
  const skills = main.locator('button.plugin-row');
  await expect(skills.first()).toBeVisible();
  const some = await skills.count();
  await search.fill('zz-none');
  await expect(skills).toHaveCount(0);
  await search.fill('');
  await expect(skills).toHaveCount(some);
  await main.getByRole('button', { name: 'Refresh' }).click();
  await expect(skills).toHaveCount(some);
  await skills.first().click();
  const detail = page.getByRole('dialog');
  await detail.getByRole('button', { name: 'Skill actions' }).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await detail.getByRole('button', { name: 'Close' }).click();
  await expect(detail).toHaveCount(0);
  await main.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(async () => (await openedExternal(harness)).at(-1)).toContain('developers.openai.com/codex/skills');
  await main.getByRole('button', { name: 'Skill settings' }).click();
  await expect(page.getByPlaceholder('Search skills').first()).toBeVisible();
  await expect(page.locator('.settings-nav')).toBeVisible();

  // the MCP editor: each transport's rows add and remove, Back returns to the list
  const settings = page.locator('.ps');
  await settings.getByRole('tab', { name: /^MCPs/ }).click();
  await settings.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add MCP server' }).click();
  const remove = settings.getByRole('button', { name: 'Remove' });
  for (const [transport, add] of [
    ['Streamable HTTP', 'Add header'],
    ['STDIO', 'Add argument'],
  ]) {
    await settings.getByRole('button', { name: transport, exact: true }).click();
    const rows = await remove.count();
    await settings.getByRole('button', { name: add }).click();
    await expect(remove).toHaveCount(rows + 1);
    // a field's only row can't be removed: take one of the two the Add made
    await remove.and(settings.locator(':enabled')).last().click();
    await expect(remove).toHaveCount(rows);
  }
  await settings.locator('.ps-back').click();
  await expect(settings.getByRole('tab', { name: /^MCPs/ })).toBeVisible();
  await page.keyboard.press('Escape');

  // the Claude tab: a skill's name opens its detail, and the settings link
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await side.getByRole('button', { name: 'Skills' }).click();
  await tab('Claude Code').click();
  await main.getByRole('button', { name: 'disk-skill' }).click();
  await detail.getByRole('button', { name: 'Close' }).click();
  await expect(detail).toHaveCount(0);
  await main.getByRole('button', { name: 'Claude Code settings' }).click();
  await expect(page.locator('.settings-tabs').getByRole('button', { name: 'Extensions', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
