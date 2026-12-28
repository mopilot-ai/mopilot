// The servers a chat started (docs/dev-servers.md): one an agent's command leaves running shows in the summary, opens in the browser pane and stops; one typed into a terminal asks before it stops.
// e2e-covers: src/components/panels/SummaryServers.tsx src/components/panels/serverSource.ts shared/chatServers.mjs electron/app/chatServersWiring.cjs
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: { summaryOpen: true, ...SYSTEM_THEME } } });

/** A small server that prints its address, as dev servers do. */
const server = (dir: string, file: string, title: string) => {
  const script = path.join(dir, file);
  fs.writeFileSync(
    script,
    `require('node:http').createServer((q, s) => s.end('<title>${title}</title><h1>${title}</h1>'))
  .listen(0, '127.0.0.1', function () { console.log('Local: http://localhost:' + this.address().port + '/'); });`,
  );
  return script;
};

test('a server an agent left running and one typed into a terminal show, open and stop', async ({ harness, page }) => {
  const { app, dir } = harness;
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(dir, 'home', f), '');
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(`SERVE ${server(dir, 'agentserver.cjs', 'Agent page')}`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const rail = page.locator('.summary-servers');
  const agentRow = rail.locator('.summary-task').filter({ hasText: 'agentserver' });
  await expect(agentRow).toContainText(/:\d+/, { timeout: 30_000 });
  await shootBoth(page, app, 'chat-servers-row');
  await app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Toggle Terminal') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  const panel = page.locator('.bottom-panel');
  await expect(panel.locator('.bottom-tab')).toHaveCount(1);
  await panel.locator('.term-view').click();
  const extra = server(dir, 'extraserver.cjs', 'Extra page');
  await page.keyboard.type(`node '${extra}' & node '${server(dir, 'typedserver.cjs', 'Typed page')}'`);
  await page.keyboard.press('Enter');
  await expect(panel.locator('.xterm-rows')).toContainText('Local: http://localhost:', { timeout: 30_000 });
  const typedRow = rail.locator('.summary-task').filter({ hasText: 'typedserver' });
  await expect(typedRow).toContainText(/:\d+/, { timeout: 30_000 });

  // one a person started asks first: no leaves it running
  const asked: string[] = [];
  page.once('dialog', (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await typedRow.getByRole('button', { name: 'Stop typedserver' }).click();
  expect(asked).toEqual(['Stop typedserver? You started it in a terminal.']);
  await expect(typedRow).toBeVisible();
  await shootBoth(page, app, 'chat-servers-two');

  // and yes ends it
  const extraRow = rail.locator('.summary-task').filter({ hasText: 'extraserver' });
  await expect(extraRow).toContainText(/:\d+/, { timeout: 30_000 });
  page.once('dialog', (d) => void d.accept());
  await extraRow.getByRole('button', { name: 'Stop extraserver' }).click();
  await expect(extraRow).toHaveCount(0, { timeout: 30_000 });

  // one the agent left running stops without a question, and its row goes
  await agentRow.getByRole('button', { name: 'Stop agentserver' }).click();
  await expect(agentRow).toHaveCount(0, { timeout: 30_000 });

  // the browser pane takes the summary's place, so a page is opened last
  await typedRow.getByTitle('Open typedserver in Browser').click();
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getTitle())), { timeout: 30_000 })
    .toContain('Typed page');
});
