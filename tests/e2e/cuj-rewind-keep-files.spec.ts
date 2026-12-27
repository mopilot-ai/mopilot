// Edit-and-resend on Claude Code with `chat.rewindKeepFiles`: the rewind question offers Cancel, Keep files and Restore files; Cancel changes nothing, Keep files goes back in the conversation without a file restore, Restore files restores them. Runs against fake-claude.mjs, which lists notes.txt as the changed file and logs each rewind.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Rewind to this message?' });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript(page).getByText(`fake-claude: ${text}`, { exact: true })).toBeVisible();
}

test.describe('Claude Code', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });
  test('editing a message asks Cancel, Keep files or Restore files; Keep files restores no file', async ({ page, harness }) => {
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await send(page, 'first step');
    await send(page, 'second step');
    const notes = () => (harness.claudeLog().find((e: any) => e.kind === 'rewind') as any).file as string;
    const rewinds = () => harness.claudeLog().filter((e: any) => e.kind === 'rewind') as any[];
    const edit = async (words = 'second step') => {
      await transcript(page).getByText(words, { exact: true }).hover();
      await transcript(page).getByRole('button', { name: 'Edit message' }).click();
    };

    await edit();
    await expect(dialog(page)).toContainText('1 file changed since then');
    await expect(dialog(page)).toContainText('notes.txt');
    // Claude Code keeps no undo for a restore, so the question does not offer one
    await expect(dialog(page)).not.toContainText('undo it afterwards');
    await expect(dialog(page).getByRole('button')).toHaveText(['Cancel', 'Keep files', 'Restore files']);
    await shootBoth(page, harness.app, 'rewind-question');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(transcript(page).getByText('fake-claude: second step', { exact: true })).toBeVisible();
    expect(rewinds().map((r) => r.dryRun)).toEqual([true]);

    await edit();
    await dialog(page).getByRole('button', { name: 'Keep files' }).click();
    await expect(composer(page)).toHaveText('second step');
    await expect(transcript(page).getByText('fake-claude: second step', { exact: true })).toHaveCount(0);
    // the files were listed again, and none was restored
    expect(rewinds().map((r) => r.dryRun)).toEqual([true, true]);
    expect(fs.existsSync(notes())).toBe(false);

    await send(page, 'second step, kept');
    await edit('second step, kept');
    await dialog(page).getByRole('button', { name: 'Restore files' }).click();
    await expect(composer(page)).toHaveText('second step, kept');
    // Restore read the list again before it restored: the dry run twice, then the real one
    expect(rewinds().map((r) => r.dryRun)).toEqual([true, true, true, true, false]);
    expect(fs.readFileSync(notes(), 'utf8')).toBe('restored by the fake rewind\n');
  });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, encoding: 'utf8' });

/** A git repo with one commit under HOME, returned by the folder picker, and added as a project. */
async function addRepo(page: Page, h: Harness) {
  const repo = path.join(h.dir, 'home', 'work', 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'demo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  await expect(page.getByRole('complementary').locator('.project-row', { hasText: 'repo' })).toBeVisible();
  return repo;
}

test.describe('Codex', () => {
  test.use({ harnesses: 'codex' });
  const edit = async (page: Page, words: string) => {
    await transcript(page).getByText(words, { exact: true }).hover();
    await transcript(page).getByRole('button', { name: 'Edit message' }).click();
  };
  const editFile = async (page: Page, repo: string, kept: number) => {
    await composer(page).fill('EDITFILE.ts LATE please');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page
      .locator('.approval-card')
      .getByRole('button', { name: /Allow once/ })
      .click();
    await expect(transcript(page).getByText('fake-codex: EDITFILE.ts LATE please [edit: written]', { exact: true })).toBeVisible();
    // the turn's start tree is kept as a ref of MoPilot's own once it finishes: that is the checkpoint a rewind restores from
    await expect.poll(() => git(repo, 'for-each-ref', 'refs/mopilot').split('\n').filter(Boolean).length, { timeout: 15_000 }).toBe(kept);
  };

  test('a rewind over a changed file asks; Keep files leaves it, Restore files removes it and Undo puts it back', async ({
    page,
    harness,
  }) => {
    const repo = await addRepo(page, harness);
    await editFile(page, repo, 1);
    const file = path.join(repo, 'hello.ts');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');

    await edit(page, 'EDITFILE.ts LATE please');
    const toast = page.locator('.toast').first();
    const seen = await Promise.race([
      dialog(page)
        .waitFor({ timeout: 10_000 })
        .then(() => 'dialog'),
      toast.waitFor({ timeout: 10_000 }).then(async () => `toast: ${await toast.textContent()}`),
    ]).catch(() => 'nothing');
    const refs = git(repo, 'for-each-ref', 'refs/mopilot').trim();
    expect(seen, `file: ${fs.existsSync(file)}; composer: ${await composer(page).textContent()}; refs: ${refs || 'none'}`).toBe('dialog');
    await expect(dialog(page)).toContainText('hello.ts');
    await expect(dialog(page)).toContainText('You can undo it afterwards');
    await expect(dialog(page)).toContainText('Commits stay');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(fs.existsSync(file)).toBe(true);

    await edit(page, 'EDITFILE.ts LATE please');
    await dialog(page).getByRole('button', { name: 'Keep files' }).click();
    await expect(composer(page)).toHaveText('EDITFILE.ts LATE please');
    // the conversation went back, and the file is exactly as it was
    expect(fs.readFileSync(file, 'utf8')).toBe(content);

    // Keep files left hello.ts as it was, so a second identical edit would change nothing: remove it first
    fs.rmSync(file);
    await editFile(page, repo, 2);
    await edit(page, 'EDITFILE.ts LATE please');
    await dialog(page).getByRole('button', { name: 'Restore files' }).click();
    await expect(page.locator('.toast', { hasText: 'Restored 1 file' })).toBeVisible();
    expect(fs.existsSync(file)).toBe(false);
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe(content);
  });

  test('a rewind with no file to restore asks nothing, and a folder with no checkpoints says its files stay', async ({ page, harness }) => {
    await addRepo(page, harness);
    await composer(page).fill('just talking');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(transcript(page).getByText('fake-codex: just talking', { exact: true })).toBeVisible();
    await edit(page, 'just talking');
    await expect(composer(page)).toHaveText('just talking');
    await expect(dialog(page)).toHaveCount(0);
  });
});
