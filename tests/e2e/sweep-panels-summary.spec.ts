// Bug bash: the summary beside a chat, its menu and sections, and the Outputs and Usage panes it opens.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { addSweepProject, auditSizes, chat, git, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'both' });

test('sweep: summary menu, sections, sources, branch and the panes it opens', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const { repo, remote } = await addSweepProject(harness);
  git(repo, 'add', 'src/main.ts');
  git(repo, 'commit', '-q', '-m', 'ahead of the remote');
  await chat(page, 'see https://example.com/a-source and hello');
  const step = (s: string) => console.log(`STEP ${s}`);
  const summary = page.locator('.summary-panel');
  // it is open unless closed: wait for it before pressing its button, which would hide one still coming
  const showSummary = async () => {
    const there = await summary.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    );
    if (!there) await page.getByRole('button', { name: 'Summary', exact: true }).click();
  };
  await showSummary();
  await expect(summary).toBeVisible();
  const text = async () => (await summary.innerText()).replace(/\n/g, ' / ');
  console.log('PANE:', (await text()).slice(0, 600));
  const controls = async () =>
    (
      await summary
        .locator('button:visible, a:visible, input:visible')
        .evaluateAll((b) =>
          b.map((x) => (x.getAttribute('aria-label') || x.getAttribute('title') || x.textContent || '').trim().slice(0, 40)),
        )
    ).join(' ; ');
  console.log('BUTTONS:', await controls());
  await auditSizes(page, '.summary-panel', 'summary');

  step('the pull request row says why it is unavailable');
  await expect(summary).toContainText('Pull request unavailable');
  await expect(summary).toContainText(/GitHub remote|GitHub CLI|GitHub did not answer|limiting requests/);

  step('session menu');
  const menu = summary.getByRole('button', { name: 'Session actions', exact: true });
  await menu.click();
  console.log('MENU session:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);

  step('sections fold by mouse and keys');
  // held by element: opening a section adds buttons of its own, which would shift a position
  const headers = await summary.locator('button[aria-expanded]:visible').elementHandles();
  for (const [i, header] of headers.entries()) {
    const before = await header.getAttribute('aria-expanded');
    await header.press('Enter');
    await expect.poll(() => header.getAttribute('aria-expanded'), `section ${i} toggles by Enter`).not.toBe(before);
    await header.click();
    await expect.poll(() => header.getAttribute('aria-expanded'), `section ${i} toggles back by click`).toBe(before);
  }

  step('Alt-click a section header opens or closes every section');
  const sections = summary.locator('details.rail-section');
  const openCount = () => sections.evaluateAll((all) => all.filter((d) => (d as HTMLDetailsElement).open).length);
  const total = await sections.count();
  const lead = sections.first().locator('summary').first();
  await expect(sections.first()).toHaveAttribute('open', '');
  await lead.click({ modifiers: ['Alt'] });
  await expect.poll(openCount).toBe(0);
  await lead.click({ modifiers: ['Alt'] });
  await expect.poll(openCount).toBe(total);

  step('branch: recent commits and push');
  const commits = summary.getByRole('button', { name: 'Recent commits', exact: true });
  await expect(commits).toBeVisible();
  await commits.click();
  await expect(summary.locator('.commit-history')).toContainText('ahead of the remote');
  await summary.locator('.commit-history button').first().click();
  const sha = git(repo, 'rev-parse', 'HEAD');
  await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(sha);
  await commits.click();
  await expect(summary.locator('.commit-history')).toHaveCount(0);
  const push = summary.getByRole('button', { name: /^Push/ });
  await expect(push.first()).toBeVisible();
  await push.first().click();
  await expect.poll(() => git(remote, 'log', '-1', '--format=%s', 'main')).toBe('ahead of the remote');
  await page.waitForTimeout(1500);
  console.log('AFTER push:', (await text()).slice(0, 400));

  step('add a source: Escape, a bad address, a good one');
  const add = summary.getByRole('button', { name: /Add (a )?source/i }).first();
  await expect(add).toBeVisible();
  await add.click();
  const url = summary.getByRole('textbox', { name: 'Source URL' });
  await expect(url).toBeFocused();
  await url.press('Escape');
  await expect(url).toHaveCount(0);
  await add.click();
  await url.fill('not an address');
  await url.press('Enter');
  await page.waitForTimeout(500);
  console.log('BOOKMARKS bad source:', (await text()).slice(-300));
  await url.fill('https://example.org/added');
  await url.press('Enter');
  // an added link goes with the next message; it is listed as a source once sent
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toContainText('example.org');
  await auditSizes(page, '.summary-panel', 'summary with a source');

  step('changes row opens the pane');
  const changes = summary.getByRole('button', { name: /Changes|uncommitted/i }).first();
  await expect(changes).toBeVisible();
  await changes.click();
  await expect(page.locator('.changes-pane')).toBeVisible();

  step('the Summary button brings the summary back over the side pane');
  const button = page.getByRole('button', { name: 'Summary', exact: true });
  await expect(summary).toHaveCount(0);
  await button.click();
  await expect(summary).toBeVisible();
  await expect(page.locator('.side-pane')).toHaveCount(0);

  step('outputs and usage panes');
  for (const [item, label] of [
    [/Outputs/, 'Session outputs'],
    [/Usage/, 'Session usage'],
  ] as const) {
    await showSummary();
    await menu.click();
    await page.getByRole('menuitem', { name: item }).click();
    const pane = page.getByRole('region', { name: label });
    await expect(pane).toBeVisible();
    await page.waitForTimeout(800);
    console.log(`PANE: ${label}:`, (await pane.innerText()).replace(/\n/g, ' / ').slice(0, 400));
    await auditSizes(page, '.side-pane', label);
    // Refresh reads the plan's limits again, which the fake harness records
    if (label === 'Session usage') {
      const reads = () => harness.codexLog().filter((e) => e.method === 'account/rateLimits/read').length;
      const before = reads();
      await pane.getByRole('button', { name: 'Refresh usage', exact: true }).click();
      await expect.poll(reads).toBeGreaterThan(before);
    }
  }

  step('no git folder');
  fs.renameSync(path.join(repo, '.git'), path.join(repo, 'git-away'));
  await page.waitForTimeout(5000);
  await showSummary();
  console.log('PANE: not a repo:', (await text()).slice(0, 300));
  expect.soft(errors).toEqual([]);
});
