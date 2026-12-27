// Moving a chat to another project, on Claude Code, Codex and an ACP agent: the sidebar files it there, the next answer comes from the new folder and knows the earlier words; a running turn refuses it, and a worktree keeps its changed file.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, type Harness, test } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { addProject, dialog, group, openFromPalette, project } from './fixtures/moveChat';
import { codexLogin } from './fixtures/peerChats';
import { standaloneNewChat } from './fixtures/sidebar';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'both', acp: { kimi: {} }, seed: { ...codexLogin, uiState: { prefs: SYSTEM_THEME.prefs } } });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const main = (page: Page) => page.getByRole('main');
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });
const remoteSwitch = (page: Page) => page.locator('.summary-environment').getByRole('switch', { name: 'Remote Control' });
const rowIds = (page: Page) =>
  page.locator('[data-sidebar-chat]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-sidebar-chat')!));

/** The id of the one chat whose row is new since `before`; a row shown in two lists counts once. */
async function newChatRow(page: Page, before: Set<string>) {
  const fresh = async () => [...new Set(await rowIds(page))].filter((id) => !before.has(id));
  await expect.poll(fresh).toHaveLength(1);
  return (await fresh())[0]!;
}

async function newChat(page: Page, agent: 'Codex' | 'Claude Code' | 'Kimi Code') {
  // a project whose last chat moved away leaves the sidebar's list, so the new chat's project is picked above the composer
  await standaloneNewChat(page).click();
  await page.locator('.home-project').click();
  await page
    .locator('.project-menu')
    .getByRole('option', { name: /^alpha/ })
    .click();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: agent }).click();
  // picking a model is what moves the new chat to that agent; an ACP agent's row does it by itself
  if (agent === 'Claude Code') await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  if (agent === 'Codex') await page.locator('.hp-models .menu-item').first().click();
  await page.keyboard.press('Escape');
}

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function turn(page: Page, text: string, fake: string) {
  await send(page, text);
  await expect(main(page).getByText(`${fake}: ${text}`).first()).toBeVisible();
  await expect(stop(page)).toHaveCount(0);
}

/** Starts a chat in alpha and answers its new row's id. */
async function chatWithTwoTurns(page: Page, agent: 'Codex' | 'Claude Code' | 'Kimi Code', fake: string) {
  const before = new Set(await rowIds(page));
  await newChat(page, agent);
  await turn(page, 'remember KEPT-first', fake);
  await turn(page, 'and KEPT-second', fake);
  return newChatRow(page, before);
}

/** The chat menu's Open in submenu, then Move to project. */
async function openFromMenu(page: Page, id: string) {
  const row = page.locator(`[data-sidebar-chat="${id}"]`).first();
  await row.hover();
  await row.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open in' }).click();
  await page.getByRole('menuitem', { name: 'Move to project…' }).click();
}

/** The move, what the chat shows afterwards, and the next answer from the new folder. */
async function moveAndAsk(page: Page, id: string, fake: string) {
  await project(page, 'beta').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(main(page).getByText('Moved from alpha to beta')).toBeVisible();
  await expect(group(page, 'beta').locator(`[data-sidebar-chat="${id}"]`).first()).toBeVisible();
  await expect(group(page, 'alpha').locator(`[data-sidebar-chat="${id}"]`)).toHaveCount(0);
  await expect(main(page).getByText(`${fake}: remember KEPT-first`).first()).toBeVisible();
  await send(page, 'WHERE are we');
  await expect(
    main(page)
      .getByText(/\[in beta; knows KEPT-first KEPT-second\]/)
      .first(),
  ).toBeVisible();
  await expect(stop(page)).toHaveCount(0);
}

/** Links the open Claude Code chat to claude.ai, and answers the on and off requests its CLIs got, oldest first. */
async function linkToClaude(page: Page, h: Harness) {
  await composer(page).fill('/remote');
  await page.locator('.slash-panel .add-panel-item', { hasText: 'Remote Control' }).click();
  await expect(remoteSwitch(page)).toHaveAttribute('aria-checked', 'true');
  return () =>
    h
      .claudeLog()
      .filter((e) => e.kind === 'in' && e.msg.type === 'control_request' && e.msg.request.subtype === 'remote_control')
      .map((e) => (e as any).msg.request.enabled);
}

/** Forks the moved chat from its menu: the fork is filed under beta, and its next answer comes from there with all the words. */
async function forkAndAsk(page: Page, id: string, fake: string) {
  const before = new Set(await rowIds(page));
  const row = page.locator(`[data-sidebar-chat="${id}"]`).first();
  await row.hover();
  await row.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Fork/ }).click();
  const fork = await newChatRow(page, before);
  await expect(page.locator(`[data-sidebar-chat="${fork}"][aria-current="page"]`).first()).toBeVisible();
  await expect(main(page).getByText(`${fake}: remember KEPT-first`).first()).toBeVisible();
  await send(page, 'WHERE is KEPT-fork');
  await expect(
    main(page)
      .getByText(/\[in beta; knows KEPT-first KEPT-second KEPT-fork\]/)
      .first(),
  ).toBeVisible();
  await expect(stop(page)).toHaveCount(0);
  await expect(group(page, 'beta').locator(`[data-sidebar-chat="${fork}"]`).first()).toBeVisible();
  await expect(group(page, 'alpha').locator(`[data-sidebar-chat="${fork}"]`)).toHaveCount(0);
  expect([...new Set(await rowIds(page))].filter((x) => !before.has(x))).toEqual([fork]);
}

test('a chat moves to another project and goes on there, on each agent', async ({ harness }) => {
  const { page, app } = harness;
  await expect(composer(page)).toBeVisible();
  await addProject(page, harness, 'alpha');
  await addProject(page, harness, 'beta');

  await test.step('Claude Code, from the chat menu', async () => {
    const id = await chatWithTwoTurns(page, 'Claude Code', 'fake-claude');
    const links = await linkToClaude(page, harness);
    await openFromMenu(page, id);
    await expect(dialog(page)).toContainText('Files and uncommitted changes stay in the old folder.');
    await expect(dialog(page)).toContainText('The chat goes on in the new project’s own folder.');
    await expect(dialog(page)).not.toContainText('A new agent session');
    await expect(project(page, 'beta')).toBeVisible();
    await expect(project(page, 'alpha')).toHaveCount(0);
    await expect(dialog(page).locator('.project-menu')).toHaveCSS('box-shadow', 'none');
    await shootBoth(page, app, 'move-dialog');
    await moveAndAsk(page, id, 'fake-claude');
    // the old folder's session is off claude.ai, and the message above linked the one the chat goes on in
    await expect.poll(links).toEqual([true, false, true]);
    await expect(remoteSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await shootBoth(page, app, 'move-line');
    await forkAndAsk(page, id, 'fake-claude');
    await shootBoth(page, app, 'move-fork');
  });

  await test.step('Codex, from the palette, refused while a turn runs', async () => {
    const id = await chatWithTwoTurns(page, 'Codex', 'fake-codex');
    await send(page, 'SLOW work');
    await expect(stop(page)).toBeVisible();
    await openFromPalette(page);
    await expect(dialog(page).getByRole('alert')).toHaveText('Wait for the turn to finish');
    await expect(project(page, 'beta')).toHaveCount(0);
    await shootBoth(page, app, 'move-refused');
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await stop(page).click();
    await expect(stop(page)).toHaveCount(0);
    await openFromPalette(page);
    await moveAndAsk(page, id, 'fake-codex');
    await forkAndAsk(page, id, 'fake-codex');
  });

  await test.step('an ACP agent, told before that its session is new', async () => {
    const id = await chatWithTwoTurns(page, 'Kimi Code', 'fake-acp');
    await openFromMenu(page, id);
    await expect(dialog(page)).toContainText('A new agent session there gets this conversation with your next message.');
    await shootBoth(page, app, 'move-dialog-new-session');
    await moveAndAsk(page, id, 'fake-acp');
  });
});

test('a chat in a worktree moves on to the other project and leaves its changed file where it was', async ({ harness }) => {
  const { page, app } = harness;
  await expect(composer(page)).toBeVisible();
  await addProject(page, harness, 'alpha');
  await addProject(page, harness, 'beta');
  const before = new Set(await rowIds(page));
  await newChat(page, 'Codex');
  await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
  await expect(page.locator('label.ctx-check input')).toBeChecked();
  await turn(page, 'remember KEPT-first', 'fake-codex');
  const worktree = harness
    .codexLog()
    .filter((e) => e.method === 'thread/start' && !e.params.ephemeral)
    .map((e) => e.params.cwd as string)
    .find((cwd) => cwd.includes(`${path.sep}.mopilot${path.sep}worktrees${path.sep}`))!;
  const changed = path.join(worktree, 'README.md');
  fs.writeFileSync(changed, 'changed and not committed\n');
  await turn(page, 'and KEPT-second', 'fake-codex');
  const id = await newChatRow(page, before);
  await openFromMenu(page, id);
  await expect(project(page, 'alpha')).toHaveCount(0);
  await expect(dialog(page)).toContainText('Its worktree and uncommitted changes stay with the old project.');
  await shootBoth(page, app, 'move-dialog-worktree');
  // the worktree came from alpha: the line names that project
  await moveAndAsk(page, id, 'fake-codex');
  expect(fs.readFileSync(changed, 'utf8')).toBe('changed and not committed\n');
});

/** A paste of one 1x1 PNG into the message box, as a copied screenshot arrives. */
async function pastePicture(page: Page) {
  await composer(page).evaluate((box) => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'screenshot.png', { type: 'image/png' }));
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.attachment.image')).toHaveCount(1);
}

test('the first message after a move shows its own picture, also where an earlier one was handed over', async ({ harness }) => {
  const { page, app } = harness;
  await expect(composer(page)).toBeVisible();
  await addProject(page, harness, 'alpha');
  await addProject(page, harness, 'beta');
  const pictures = (text: string) => main(page).locator('.user-message', { hasText: text }).locator('.user-image');
  const switchTo = async (agent: string, model: string, text: string) => {
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: agent }).click();
    await page.locator('.hp-models .menu-item', { hasText: model }).first().click();
    await expect(page.locator('.switch-chip')).toContainText(`continues on ${agent}`);
    await send(page, text);
    await expect(main(page).locator('.user-message', { hasText: text })).toBeVisible();
    await expect(page.locator('.switch-chip')).toHaveCount(0);
    await expect(stop(page)).toHaveCount(0);
  };
  await newChat(page, 'Codex');
  await pastePicture(page);
  await turn(page, 'remember KEPT-first', 'fake-codex');
  await expect(pictures('remember KEPT-first')).toHaveCount(1);
  await switchTo('Claude Code', 'Fake Sonnet', 'and KEPT-second');
  await switchTo('Codex', '', 'back KEPT-third');

  await openFromPalette(page);
  await expect(dialog(page)).toContainText('A new agent session there gets this conversation with your next message.');
  await project(page, 'beta').click();
  await expect(main(page).getByText('Moved from alpha to beta')).toBeVisible();
  await pastePicture(page);
  await send(page, 'WHERE goes this one');
  await expect(
    main(page)
      .getByText(/\[in beta; knows KEPT-first/)
      .first(),
  ).toBeVisible();
  await expect(stop(page)).toHaveCount(0);
  await expect(pictures('WHERE goes this one')).toHaveCount(1);
  await shootBoth(page, app, 'move-picture');
  // a turn far from the screen is a placeholder until the person scrolls to it
  await main(page).locator('.user-message', { hasText: 'WHERE goes this one' }).hover();
  await page.mouse.wheel(0, -50_000);
  await expect(pictures('remember KEPT-first')).toHaveCount(1);
});
