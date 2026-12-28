// Bug bash: the API key's Open dashboard, Codex credits' Add more, the crowded-context note's MCP buttons and a directory install's output, pressed.
// e2e-covers: src/components/harness/Usage.tsx src/components/harness/OwnMcp.tsx src/components/harness/RegistryInstallOutput.tsx electron/harness/acp/ownMcp.cjs
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { captureExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

const REWRITE = pathToFileURL(path.join(__dirname, 'fixtures', 'fakeWireRewrite.mjs')).href;

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

/** Accounts & billing with both providers' Advanced folds open (their Pay with and credits rows). */
async function openAccounts(page: Page) {
  await openSettings(page);
  await page.locator('.side-row', { hasText: 'Accounts & billing' }).click();
  for (const h of ['claude', 'codex']) {
    const fold = page.locator('details.acct-advanced', { has: page.locator(`#billing-${h}`) });
    if (!(await fold.count())) continue;
    if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await fold.locator('summary').click();
  }
}

test.describe('both providers on an API key', () => {
  test.use({
    harnesses: 'both',
    env: { FAKE_CODEX_AUTH: 'api-key' },
    seed: {
      files: ({ codexHome }: Dirs) =>
        fs.writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-test-sweep' })),
    },
  });

  test('Open dashboard opens each provider’s usage page', async ({ page, harness }) => {
    const opened = await captureExternal(harness);
    await openAccounts(page);
    // Claude Code: the key is saved through Pay with, as a person does it
    const pay = page.locator('#billing-claude .settings-row', { hasText: 'Pay with' });
    await pay.getByRole('button', { name: 'API key', exact: true }).click();
    await pay.getByPlaceholder(/sk-ant/).fill('sk-ant-test-sweep');
    await pay.getByRole('button', { name: 'Save' }).click();
    for (const [provider, url] of [
      ['Anthropic', 'https://console.anthropic.com/settings/usage'],
      ['OpenAI', 'https://platform.openai.com/usage'],
    ]) {
      const note = page.locator('.settings-group', { hasText: `Running on your ${provider} API key` });
      await note.getByRole('button', { name: 'Open dashboard' }).click();
      await expect.poll(async () => (await opened()).at(-1)).toBe(url);
    }
  });
});

/** A `node` the login shell finds first, so the fake Codex (run through `env node`) starts with the rewrite. */
const toolDir = path.join(os.tmpdir(), `mopilot-sweep-tools-${process.pid}`);
function tool(name: string, body: string) {
  const dir = path.join(toolDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return dir;
}

test.describe('Codex with credits', () => {
  test.use({
    harnesses: 'codex',
    shellPath: [tool('node', `exec "${process.execPath}" --import "${REWRITE}" "$@"`)],
    seed: { files: codexCliLogin },
  });

  test('Add more opens the ChatGPT usage page', async ({ page, harness }) => {
    const opened = await captureExternal(harness);
    await openAccounts(page);
    const row = page.locator('.settings-row', { hasText: 'Codex credits' });
    await expect(row).toContainText('62,373.56');
    await row.getByRole('button', { name: 'Add more' }).click();
    await expect.poll(async () => (await opened()).at(-1)).toBe('https://chatgpt.com/codex/settings/usage');
  });
});

// two servers in the user's own opencode settings
function opencodeConfig({ home }: Dirs) {
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const remote = (name: string) => ({ type: 'remote', url: `https://example.test/${name}` });
  fs.writeFileSync(path.join(dir, 'opencode.json'), JSON.stringify({ mcp: { github: remote('gh'), linear: remote('linear') } }));
}

/** The fake opencode reports a nearly full context and records what it was started with. Before the first message. */
function crowd(harness: Harness) {
  const bin = path.join(harness.dir, 'acp-bin', 'opencode');
  const log = path.join(harness.dir, 'wire.jsonl');
  const script = fs.readFileSync(bin, 'utf8');
  fs.writeFileSync(
    bin,
    script.replace(
      `exec "${process.execPath}" `,
      `export MOPILOT_E2E_WIRE_LOG='${log}'\nexec "${process.execPath}" --import "${REWRITE}" `,
    ),
  );
  /** The MCP servers the newest opencode process was told to leave off. */
  return () => {
    const last = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').at(-1) : null;
    const config = last ? JSON.parse(last).config : null;
    return Object.keys((config && JSON.parse(config).mcp) || {}).sort();
  };
}

async function newOpencodeChat(page: Page) {
  await page.getByRole('button', { name: 'New chat' }).first().click();
  const picker = page.getByRole('button', { name: 'Select model' });
  await expect(picker).toBeVisible();
  if (!/opencode/i.test((await picker.textContent()) ?? '')) {
    await picker.click();
    await page.getByRole('button', { name: 'Select harness and model' }).click();
    await page.locator('.hp-harnesses .hp-row', { hasText: 'opencode' }).click();
  }
}

async function send(page: Page, text: string) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(text);
  await expect(composer).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-acp: ${text}`, { exact: true })).toBeVisible({ timeout: 30_000 });
}

const note = (page: Page) => page.locator('.own-mcp');
const press = (page: Page, name: string) => note(page).getByRole('button', { name, exact: true }).click();

test.describe('a crowded opencode chat', () => {
  test.use({ harnesses: 'codex', acp: { opencode: { usage: true, loadSession: true } }, seed: { files: opencodeConfig } });

  test('Turn off and back on change what the next message starts with', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const off = crowd(harness);
    await newOpencodeChat(page);
    await send(page, 'hello');
    await expect(note(page)).toContainText('may be filling');
    expect(off()).toEqual([]);
    await press(page, 'Turn off github');
    await expect(note(page).getByRole('button', { name: 'Turn github back on', exact: true })).toBeVisible();
    await send(page, 'second');
    await expect.poll(off).toEqual(['github']);
    await press(page, 'Turn github back on');
    await expect(note(page).getByRole('button', { name: 'Turn off github', exact: true })).toBeVisible();
    await send(page, 'third');
    await expect.poll(off).toEqual([]);
  });

  test('a server MoPilot runs itself is not offered to turn off', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const off = crowd(harness);
    // Settings › Connectors adds it: MoPilot runs github from now on, and opencode's own copy stays off
    const added = await page.evaluate(() =>
      (window as any).native.gateway.add({ name: 'github', launch: { type: 'http', url: 'https://example.test/gh' }, auth: 'none' }, null),
    );
    expect(added.ok).toBe(true);
    await newOpencodeChat(page);
    await send(page, 'hello');
    expect(off()).toEqual(['github']);
    await expect(note(page).getByRole('button', { name: 'Turn off linear', exact: true })).toBeVisible();
    await expect(note(page).getByRole('button', { name: /github/ })).toHaveCount(0);
  });
});

test.describe('a crowded opencode chat with every server unloaded by an older choice', () => {
  test.use({
    harnesses: 'codex',
    acp: { opencode: { usage: true, loadSession: true } },
    seed: { files: opencodeConfig, uiState: { prefs: { acpMcp: { opencode: { load: false } } } } },
  });

  test('Load them again loads them from the next message', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const off = crowd(harness);
    await newOpencodeChat(page);
    await send(page, 'hello');
    expect(off()).toEqual(['github', 'linear']);
    await press(page, 'Load them again');
    await expect(note(page).getByRole('button', { name: 'Turn off github', exact: true })).toBeVisible();
    await send(page, 'second');
    await expect.poll(off).toEqual([]);
  });
});

test.describe('a directory agent whose install failed', () => {
  test.use({
    harnesses: 'codex',
    acp: { opencode: {} },
    shellPath: [tool('npm', 'echo "fake-npm: fetching alpha-agent"\necho "fake-npm: E404 not found"\nexit 1'), tool('npx', 'exit 1')],
    seed: {
      files: ({ userData }: Dirs) => {
        const dir = path.join(userData, 'registry-agents');
        fs.mkdirSync(dir, { recursive: true });
        const agent = {
          id: 'alpha-agent',
          name: 'alpha-agent',
          version: '1.0.0',
          description: 'the alpha agent',
          distribution: { npx: { package: 'alpha-agent' } },
        };
        fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ checkedAt: Date.now(), agents: [agent] }));
      },
    },
  });

  test('Show and Hide fold the installation output, and Show brings the same output back', async ({ page }) => {
    await openSettings(page);
    await openSettingsSection(page, 'other-harnesses');
    await page.getByRole('button', { name: 'Browse agent directory' }).click();
    const agent = page.locator('[data-registry-agent="alpha-agent"]');
    await agent.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'did not install' })).toBeVisible({ timeout: 30_000 });
    const output = agent.locator('.install-term .xterm-rows');
    for (let time = 0; time < 2; time++) {
      await agent.getByRole('button', { name: 'Show installation output' }).click();
      await expect(output).toContainText('fake-npm: E404 not found');
      await agent.getByRole('button', { name: 'Hide installation output' }).click();
      await expect(agent.locator('.install-term')).toHaveCount(0);
    }
  });
});
