// A secret given to an agent without the conversation seeing it: a pasted key becomes a chip and a 0600 file, the agent
// prints it and MoPilot shows dots (after a restart too), request_secret's card is saved and declined, Undo writes the real
// value back, the person's own message is shown and edited after a restart as they wrote it, a switch hands the next agent
// no path and its summary no value, a chat that asks another gets its reply without the path, and Settings deletes what was saved.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { openHarnessList } from './fixtures/harnessPicker';
import { ask as askChat, card, chat, codexLogin, home, journal, sidebar, transcript } from './fixtures/peerChats';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

const KEY = 'sk-proj-Ab3dE9fGh1JkLm2NoPq4RsTu';
const TYPED = 'typed-token-Zx81-qP';
const PEM = '-----BEGIN PRIVATE KEY-----\nMIItest0value1not2a3real4key5\n-----END PRIVATE KEY-----\n';
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

const paste = (page: Page, text: string) =>
  page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);

const ask = (name: string) => `CUCALL request_secret ${JSON.stringify({ name, reason: 'To deploy the preview.' })}`;

test('a secret reaches the agent as a file and never the chat', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await composer(page).focus();
  await paste(page, KEY);
  await expect(page.locator('.secret-chip-name')).toHaveValue('OPENAI_API_KEY');
  await expect(composer(page)).not.toContainText('sk-proj');
  await composer(page).pressSequentially('CATSECRET deploy');
  await shootBoth(page, harness.app, 'secret-chip');
  await composer(page).press('Enter');

  // the fake agent got the name and the file, read a 0600 file, and printed it: the chat shows dots
  await expect(page.locator('body')).toContainText('[file 600: OPENAI_API_KEY ••••••]');
  await expect(page.locator('body')).not.toContainText(KEY);
  const turns = () => harness.claudeLog().filter((e) => e.kind === 'turn') as { text?: string }[];
  expect(
    turns()
      .map((t) => t.text)
      .join('\n'),
  ).toContain('Saved secret OPENAI_API_KEY is in the file "');
  expect(JSON.stringify(turns())).not.toContain(KEY);

  await composer(page).fill(ask('DEPLOY_TOKEN'));
  await composer(page).press('Enter');
  const card = page.locator('.approval-card[data-kind="secretRequest"]');
  await expect(card).toContainText('To deploy the preview.');
  await expect(card).toContainText('The agent only gets a file. Output shows dots.');
  await card.getByLabel('DEPLOY_TOKEN').fill('postgres');
  await expect(card).toContainText('Too short or common to hide in output.');
  await shootBoth(page, harness.app, 'secret-card-common');
  await card.getByLabel('DEPLOY_TOKEN').fill(TYPED);
  await shootBoth(page, harness.app, 'secret-card');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('body')).toContainText('Saved secret DEPLOY_TOKEN is in the file');
  await expect(page.locator('body')).not.toContainText(TYPED);

  await composer(page).fill(ask('OTHER_TOKEN'));
  await composer(page).press('Enter');
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(page.locator('body')).toContainText('declined');

  // a private key keeps its line breaks, though the field is masked
  await composer(page).fill(ask('SSH_KEY'));
  await composer(page).press('Enter');
  await card.getByLabel('SSH_KEY').focus();
  await paste(page, PEM);
  await expect(card.getByLabel('SSH_KEY')).toHaveValue('\u2022\u2022\u2022\u2022\u2022\u2022 3 lines');
  await shootBoth(page, harness.app, 'secret-lines');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('body')).toContainText('Saved secret SSH_KEY is in the file');
  const file = /Saved secret SSH_KEY is in the file "([^"]+)"/.exec(await page.locator('body').innerText())![1];
  expect(fs.readFileSync(file, 'utf8')).toBe(PEM);

  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav')).toBeVisible();
  await openSettingsSection(page, 'privacy');
  await expect(page.getByRole('button', { name: 'Delete DEPLOY_TOKEN' })).toBeVisible();
  // both belong to the chat: the pasted one claimed by its first message, the asked one by its card
  await expect(page.locator('.settings-row', { hasText: 'DEPLOY_TOKEN' })).toContainText('Fake chat title');
  await expect(page.locator('.settings-row', { hasText: 'OPENAI_API_KEY' })).toContainText('Fake chat title');
  await shootBoth(page, harness.app, 'secret-settings');
  await page.getByRole('button', { name: 'Delete DEPLOY_TOKEN' }).click();
  await expect(page.getByRole('button', { name: 'Delete DEPLOY_TOKEN' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete OPENAI_API_KEY' })).toBeVisible();
});

/** A git project `name` holding app.js, added to the sidebar. */
async function addProject(page: Page, harness: Harness, name: string, content: string) {
  const repo = path.join(harness.dir, 'home', 'work', name);
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'app.js'), content);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  await expect(page.getByRole('complementary').locator('.project-row', { hasText: name })).toBeVisible();
  return path.join(repo, 'app.js');
}

/** Saves `value` as `name` through the card an agent's request_secret shows. */
async function saveThroughCard(page: Page, name: string, value: string) {
  await composer(page).fill(ask(name));
  await composer(page).press('Enter');
  const card = page.locator('.approval-card[data-kind="secretRequest"]');
  await card.getByLabel(name).fill(value);
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  // the name is the agent's to print, and a value that stands in it is covered there too
  await expect(page.locator('body')).toContainText('is in the file "');
}

const openChat = (page: Page) => page.locator('[data-sidebar-chat][aria-current="page"]').first().getAttribute('data-sidebar-chat');

test('Undo writes the real value back, and the chat still shows dots after a restart', async ({ page, harness }) => {
  // the second value stands in its own name, so its label holds it
  const before = `const key = "${KEY}"; const db = "postgres://app:password1@localhost";\nrun(key);\n`;
  const after = 'const key = process.env.KEY;\nrun(key);\n';
  // the folder has the second value in its name: Undo and the edit's own link go by the real path
  const file = await addProject(page, harness, 'password1-app', before);
  await saveThroughCard(page, 'db_password1', 'password1');

  await composer(page).focus();
  await paste(page, KEY);
  await composer(page).pressSequentially('CATSECRET first');
  await composer(page).press('Enter');
  const printed = '[file 600: OPENAI_API_KEY \u2022\u2022\u2022\u2022\u2022\u2022]';
  await expect(page.locator('body')).toContainText(printed);

  await composer(page).fill('TAKEOUTSECRET please');
  await composer(page).press('Enter');
  const asked = page.locator('.approval-card');
  await expect(asked).toBeVisible();
  await expect(page.locator('body')).not.toContainText(KEY);
  await asked.getByRole('button', { name: /Allow once/ }).click();
  await expect(page.locator('body')).toContainText('[edit: allow]');
  expect(fs.readFileSync(file, 'utf8')).toBe(after);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'Changes undone' })).toBeVisible();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'Changes restored' })).toBeVisible();
  expect(fs.readFileSync(file, 'utf8')).toBe(after);

  // the CLI's transcript holds the value; what MoPilot reads back from it does not
  const chat = await openChat(page);
  await harness.relaunch();
  const again = harness.page;
  await again.locator(`[data-sidebar-chat="${chat}"]`).first().click();
  await expect(again.locator('body')).toContainText(printed);
  await expect(again.locator('body')).toContainText('[edit: allow]');
  await expect(again.locator('body')).not.toContainText(KEY);
  // the message that gave the secret shows its name, not the line that tells the agent where the file is
  const gave = again.locator('.user-message', { hasText: 'CATSECRET first' });
  await expect(gave.locator('.mention-chip')).toHaveText('OPENAI_API_KEY');
  await expect(gave).not.toContainText('Saved secret');
  await shootBoth(again, harness.app, 'secret-read-back');
  await again.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(again.locator('.toast', { hasText: 'Changes undone' })).toBeVisible();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

test('a message edited after a restart goes out as it was written, from the same folder', async ({ page, harness }) => {
  // the folder has the secret's value for a name, and the person writes it themselves
  await addProject(page, harness, 'postgres_dev', 'x\n');
  await saveThroughCard(page, 'DB_PASSWORD', 'postgres_dev');
  const said = 'set up postgres_dev in docker';
  await composer(page).fill(said);
  await composer(page).press('Enter');
  const own = (p: Page) => p.getByRole('main').getByText(said, { exact: true });
  await expect(own(page)).toBeVisible();
  const turns = () => harness.claudeLog().filter((e) => e.kind === 'turn') as { text?: string }[];
  await expect.poll(() => turns().at(-1)?.text).toContain(said);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  const chat = await openChat(page);
  await harness.relaunch();
  const again = harness.page;
  await again.locator(`[data-sidebar-chat="${chat}"]`).first().click();
  await expect(own(again)).toBeVisible();
  await own(again).hover();
  const before = turns().length;
  await again.getByRole('main').getByRole('button', { name: 'Edit message' }).last().click();
  await again.getByRole('dialog', { name: 'Rewind to this message?' }).getByRole('button', { name: 'Restore files' }).click();
  await expect(composer(again)).toHaveText(said);
  await shootBoth(again, harness.app, 'secret-edit-again');
  await composer(again).press('Enter');
  await expect.poll(() => turns().length).toBeGreaterThan(before);
  expect(turns().at(-1)?.text).toContain(said);
});

test.describe('with Codex too', () => {
  test.use({ harnesses: 'both' });

  test('a switch hands the next agent neither the path nor the line that gave it', async ({ page, harness }) => {
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
    await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
    await composer(page).focus();
    await paste(page, KEY);
    await composer(page).pressSequentially('CATSECRET first');
    await composer(page).press('Enter');
    await expect(page.locator('body')).toContainText('[file 600: OPENAI_API_KEY \u2022\u2022\u2022\u2022\u2022\u2022]');
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Codex' }).click();
    await page.locator('.hp-models .menu-item').first().click();
    await composer(page).fill('second task');
    await composer(page).press('Enter');
    const handed = () => harness.codexLog().filter((e: any) => JSON.stringify(e).includes('<sage-handoff'));
    await expect.poll(() => handed().length).toBeGreaterThan(0);
    const text = JSON.stringify(handed());
    expect(text).toContain('CATSECRET first');
    expect(text).not.toContain('Saved secret');
    expect(text).not.toMatch(/secrets\/files\/[0-9a-f]/);
    expect(text).not.toContain(KEY);
  });

  test('a summary for the next agent that quotes a printed value says its name and dots', async ({ page, harness }) => {
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
    await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
    await composer(page).focus();
    await paste(page, KEY);
    await composer(page).pressSequentially('CATSECRET first');
    await composer(page).press('Enter');
    await expect(page.locator('body')).toContainText('[file 600: OPENAI_API_KEY \u2022\u2022\u2022\u2022\u2022\u2022]');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Codex' }).click();
    await page.locator('.hp-models .menu-item').first().click();
    await page.locator('.switch-chip').getByRole('button', { name: 'Options', exact: true }).click();
    const sheet = page.locator('.switch-sheet');
    await sheet.getByRole('button', { name: 'More options' }).click();
    await sheet.locator('.ss-opt', { hasText: 'Summary' }).click();
    await page.getByRole('button', { name: 'Switch', exact: true }).click();
    await composer(page).fill('second task');
    await composer(page).press('Enter');
    const handed = () => JSON.stringify(harness.codexLog().filter((e: any) => JSON.stringify(e).includes('<sage-handoff')));
    await expect
      .poll(handed, { timeout: 60_000 })
      .toContain('The account uses the key OPENAI_API_KEY \u2022\u2022\u2022\u2022\u2022\u2022.');
    expect(handed()).not.toContain(KEY);
    await expect(page.locator('body')).toContainText('The account uses the key');
    await expect(page.locator('body')).not.toContainText(KEY);
    await shootBoth(page, harness.app, 'secret-summary');
  });
});

test.describe('a chat that asks another', () => {
  test.use({ harnesses: 'both', seed: { ...codexLogin, uiState: SYSTEM_THEME } });

  test('gets the reply without the way to the secret file, which the other chat still shows', async ({ page, harness }) => {
    await expect(home(page)).toBeVisible();
    const keeper = await chat(page, harness, 'Claude Code', 'keep the key', 'Keeper');
    await composer(page).focus();
    await paste(page, KEY);
    await composer(page).pressSequentially('CATSECRET first');
    await composer(page).press('Enter');
    await expect(transcript(page)).toContainText('[file 600: OPENAI_API_KEY \u2022\u2022\u2022\u2022\u2022\u2022]');
    await chat(page, harness, 'Codex', 'drafting the plan', 'Asker');
    await composer(page).fill(askChat('Codex', 'ask', { id: keeper, title: 'Keeper' }, 'where-1', 'NAMESECRET which key do you use?'));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const answer = card(page, 'in', 'Keeper');
    await expect(answer).toContainText('The key is in');
    await expect(answer).toContainText('(hidden)');
    await shootBoth(page, harness.app, 'secret-peer-reply');
    for (const told of [journal(harness), harness.codexLog()].map((x) => JSON.stringify(x))) {
      expect(told).toContain('The key is in');
      expect(told).not.toMatch(/secrets\/files\/[0-9a-f]/);
    }
    // the chat's own agent wrote it, and its own chat shows what it wrote
    await sidebar(page).locator('.thread-row', { hasText: 'Keeper' }).click();
    await expect(transcript(page)).toContainText(/secrets\/files\/[0-9a-f]{24}\/OPENAI_API_KEY/);
  });
});
