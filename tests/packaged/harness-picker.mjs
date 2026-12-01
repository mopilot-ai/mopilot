// Selects a packaged journey's draft harness and its own model through the real composer picker.
async function openHarnesses(page) {
  await page.getByRole('button', { name: 'Select model' }).click();
  await page.getByRole('button', { name: 'Select harness and model' }).click();
}

/** @param {string | null} [model] */
export async function pickHarness(page, label, model = null) {
  // one picker for every harness: the same two levels whichever one the draft is on
  await openHarnesses(page);
  const row = page.locator('.hp-harnesses .hp-row', { hasText: label });
  await row.click();
  if (model) {
    const models = page.getByRole('menu', { name: label, exact: true });
    await models.getByRole('menuitemradio', { name: model, exact: true }).click();
  }
  await page.keyboard.press('Escape');
}
