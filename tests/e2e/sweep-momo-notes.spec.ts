// Bug bash 2026-12-26: every control of MoMo's home Notes is pressed, and what main receives for it (or what the page shows) is read.
// e2e-runner: nightly
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { momoSetupDone } from './fixtures/momo';
import { openHome, showHome } from './fixtures/momoHome';
import { fixtureView, scenarioView } from '../../src/components/momo/home/homeFixtures';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

test('Notes: search, a line, history, forget, a lost source and the empty page', async ({ page, harness }) => {
  test.setTimeout(150_000);
  await openHome(page);
  const intents = await tapIpc(harness, 'momoHome:intent', {
    value: { ok: true },
  });
  const sent = (intent: object) => intents.expectCall([intent]);
  await showHome(page, fixtureView(), 'Notes');

  const search = page.getByRole('searchbox', { name: 'Search notes' });
  const row = (title: string) => page.locator('li > button[aria-current]').filter({ hasText: title });
  await search.fill('renewals at');
  await expect(page.locator('li > button[aria-current]')).toHaveCount(1);
  await search.fill('zzz');
  await expect(page.getByText('No notes match.')).toBeVisible();
  await search.fill('');
  await row('Dana Lee').click();
  await expect(row('Dana Lee')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('region', { name: 'Dana Lee' })).toContainText('Runs renewals at Acme.');
  await row('Acme').first().click();
  const acme = page.getByRole('region', { name: 'Acme', exact: true });

  const line = acme.locator('li').filter({ hasText: 'Raj Patel' });
  await line.getByRole('button', { name: 'Edit', exact: true }).click();
  const box = acme.getByRole('textbox', { name: 'Edit line' });
  await expect(box).toHaveValue('Raj Patel handles IT and single sign-on');
  await box.fill('Raj left');
  await acme.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(line).toContainText('Raj Patel handles IT and single sign-on');
  await line.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(box).toHaveValue('Raj Patel handles IT and single sign-on');
  await box.fill('Raj moved to Sales');
  await acme.getByRole('button', { name: 'Save', exact: true }).click();
  await sent({
    kind: 'note.edit',
    noteId: 'n-acme',
    lineId: 'l-3',
    text: 'Raj moved to Sales',
  });
  await expect(box).toHaveCount(0);

  const why = acme.getByRole('button', { name: 'Why MoMo thinks this' }).first();
  await why.click();
  await expect(acme.getByRole('region', { name: 'Why MoMo thinks this' })).toContainText('price holds if we start Dec 1');
  await why.click();
  await expect(acme.getByRole('region', { name: 'Why MoMo thinks this' })).toHaveCount(0);

  const history = acme.getByRole('button', { name: 'History', exact: true });
  const past = acme.getByRole('region', { name: 'History' });
  await history.click();
  await expect(history).toHaveAttribute('aria-expanded', 'true');
  await past.getByRole('button', { name: 'Undo' }).nth(1).click();
  await sent({ kind: 'note.undo', noteId: 'n-acme', changeId: 'c-2' });
  await past.getByRole('button', { name: 'Restore last night' }).click();
  await sent({ kind: 'note.restore', noteId: 'n-acme' });
  await history.click();
  await expect(past).toHaveCount(0);

  const changed = acme.getByRole('status').filter({ hasText: 'Changed last night' });
  await changed.getByRole('button', { name: 'See change' }).click();
  await expect(past).toBeVisible();
  await changed.getByRole('button', { name: 'Undo' }).click();
  await sent({ kind: 'note.undo', noteId: 'n-acme', changeId: 'c-1' });

  // a refusal says the home's cause, and its fix is one press
  await intents.once({
    value: { ok: false, cause: 'Studio is offline.', fixLabel: 'Update Studio', fix: { kind: 'update-machine', machineId: 'studio' } },
  });
  await changed.getByRole('button', { name: 'Undo' }).click();
  await expect(acme.getByRole('alert')).toContainText('Studio is offline.');
  await acme.getByRole('alert').getByRole('button', { name: 'Update Studio' }).click();
  await sent({ kind: 'update-machine', machineId: 'studio' });

  await acme.getByRole('button', { name: 'Forget', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: /Forget this note/ });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await acme.getByRole('button', { name: 'Forget', exact: true }).click();
  await ask.getByRole('button', { name: 'Forget', exact: true }).click();
  await sent({ kind: 'note.forget', noteId: 'n-acme' });

  await showHome(page, scenarioView('source-gone'), 'Notes');
  const gone = page.getByRole('status', {
    name: 'Gmail needs you to sign in again',
  });
  await gone.getByRole('button', { name: 'Reconnect' }).click();
  await sent({ kind: 'source.reconnect', id: 'gmail' });
  await gone.getByRole('button', { name: 'Remove Gmail' }).click();
  await sent({ kind: 'source.remove', id: 'gmail' });

  // nothing written yet and Google not connected: connecting is this device's Google sign-in
  const empty = scenarioView('empty');
  await showHome(page, { ...empty, home: { ...empty.home, sources: [] } }, 'Notes');
  await page.getByRole('button', { name: 'Connect Gmail and Calendar' }).click();
  await sent({ kind: 'google', intent: 'connect', client: 'desktop' });
  const write = page.getByRole('button', { name: 'Write your own note' });
  await write.click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await page.getByRole('textbox', { name: 'Title' }).fill('Plans');
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Move in March.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(save).toHaveCount(0);
  await write.click();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Plans');
  await save.click();
  await sent({ kind: 'note.write', title: 'Plans', text: 'Move in March.' });
});
