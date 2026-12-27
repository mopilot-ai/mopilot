// Bug bash, transcript: the cards of messages between chats in each delivery state, the compose dialog, and the strip for
// a child session that waits on the user.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { BRIEF, backToParent, childRow, claudeProject, holdOnApproval, send } from './fixtures/linkedFamily';
import { pick } from './fixtures/peerChats';
import { SYSTEM_THEME } from './fixtures/shoot';

/** Answers the peer channels in main's place; every press changes the list the way main would, and is recorded. */
function standPeers(harness: Harness, otherId: string) {
  return harness.app.evaluate(({ ipcMain, BrowserWindow }, other) => {
    const g = globalThis as any;
    g.__peer = [];
    let me = '';
    const at = new Date().toISOString();
    const message = (id: string, out: boolean, delivery: string, reply = 'none') => ({
      id,
      out,
      delivery,
      reply,
      body: `body ${id}`,
      createdAt: at,
      updatedAt: at,
      errorCode: null,
    });
    const list = [
      message('unsure', true, 'uncertain'),
      message('waiting', true, 'queued'),
      message('broke', true, 'failed'),
      message('unwanted', true, 'queued'),
      message('asks', false, 'held'),
      message('spam', false, 'held'),
      message('question', false, 'delivered', 'awaiting'),
    ];
    const rows = () =>
      list.map(({ out, ...m }) => ({
        ...m,
        sourceChatId: out ? me : other,
        targetChatId: out ? other : me,
        sourceTitle: 'Other chat',
        targetTitle: 'Other chat',
      }));
    const next: Record<string, string> = {
      reconcile: 'delivered',
      sendNow: 'delivered',
      resume: 'queued',
      cancel: 'cancelled',
      approve: 'delivered',
      decline: 'declined',
    };
    const answer = (channel: string, fn: (...args: any[]) => unknown) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_e, ...args) => fn(...args));
    };
    answer('peer:snapshot', (chatId) => {
      me = chatId;
      return chatId === other ? [] : rows();
    });
    for (const [name, delivery] of Object.entries(next))
      answer(`peer:${name}`, (_chatId, id) => {
        g.__peer.push([name, id]);
        list.find((m) => m.id === id)!.delivery = delivery;
        for (const w of BrowserWindow.getAllWindows()) w.webContents.send('peer:changed');
      });
    answer('peer:reply', (_chatId, input) => void g.__peer.push(['reply', input.messageId, input.body]));
  }, otherId);
}

const pressed = (harness: Harness) => harness.app.evaluate(() => (globalThis as any).__peer as string[][]);

test.describe('messages between chats', () => {
  test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

  test('each delivery button acts on its message, Reply opens the dialog, the chat link opens the other chat', async ({
    page,
    harness,
  }) => {
    await send(page, 'the other chat');
    await expect(page.getByRole('main').getByText('fake-codex: the other chat', { exact: true })).toBeVisible();
    const row = page.getByRole('complementary').locator('[data-sidebar-chat]').first();
    const otherId = (await row.getAttribute('data-sidebar-chat'))!;
    await page
      .getByRole('complementary')
      .getByRole('button', { name: /^New chat/ })
      .first()
      .click();
    await standPeers(harness, otherId);
    await send(page, 'this chat');
    const card = (id: string) => page.locator('.peer-message', { hasText: `body ${id}` });
    const press = async (id: string, button: string, call: string) => {
      const b = card(id).getByRole('button', { name: button, exact: true });
      await b.click();
      await expect.poll(() => pressed(harness)).toContainEqual([call, id]);
      await expect(b).toHaveCount(0);
    };
    await press('unsure', 'Check delivery', 'reconcile');
    await press('waiting', 'Deliver now if supported', 'sendNow');
    await press('broke', 'Retry delivery', 'resume');
    await press('unwanted', 'Cancel message', 'cancel');
    await press('asks', 'Allow', 'approve');
    await press('spam', 'Decline', 'decline');

    const dialog = page.getByRole('dialog', { name: /^Reply to/ });
    const reply = card('question').getByRole('button', { name: 'Reply', exact: true });
    for (const close of [
      () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
      () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
    ]) {
      await reply.click();
      await close();
      await expect(dialog).toHaveCount(0);
    }
    await reply.click();
    await dialog.getByRole('textbox').fill('here is the answer');
    await dialog.getByRole('textbox').press('ControlOrMeta+Enter');
    await expect(dialog).toHaveCount(0);
    expect(await pressed(harness)).toContainEqual(['reply', 'question', 'here is the answer']);

    await card('asks').locator('.peer-chat-link').click();
    await expect(page.getByRole('main').getByText('fake-codex: the other chat', { exact: true })).toBeVisible();
  });
});

test.describe('Quick Chat, a chat view without its own composer', () => {
  test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

  test('Message another chat: Escape keeps the draft, Send delivers it to the chosen chat', async ({ page, harness }) => {
    await send(page, 'the other chat');
    await expect(page.getByRole('main').getByText('fake-codex: the other chat', { exact: true })).toBeVisible();
    await page.evaluate(() => (window as any).native.win.mini());
    await expect.poll(() => harness.app.windows().some((w) => w.url().endsWith('#mini'))).toBe(true);
    const mini = harness.app.windows().find((w) => w.url().endsWith('#mini'))!;
    await send(mini, 'from quick chat');
    await expect(mini.getByText('fake-codex: from quick chat', { exact: true })).toBeVisible();
    const entry = mini.getByRole('button', { name: 'Message another chat' });
    const dialog = mini.getByRole('dialog', { name: 'Message another chat' });
    const body = dialog.getByRole('textbox');
    const recipient = dialog.getByRole('combobox', { name: 'Recipient chat' });
    await entry.click();
    await recipient.selectOption({ index: 1 });
    await body.fill('please review the plan');
    await body.press('Escape');
    await expect(dialog).toHaveCount(0);
    await entry.click();
    await expect(body).toHaveValue('please review the plan');
    await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    // the small window's frames are throttled behind the main one, so no wait for the button to hold still
    await dialog.getByRole('button', { name: 'Send', exact: true }).click({ force: true });
    await expect(dialog).toHaveCount(0);
    await expect(mini.locator('.peer-message.out', { hasText: 'please review the plan' })).toHaveCount(1);
  });
});

test.describe('a child session that waits', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

  const strip = (page: Page) => page.getByRole('main').locator('.needs-you-row');

  test('its request can be folded, its name and Open lead to it', async ({ page, harness }) => {
    test.setTimeout(240_000);
    await claudeProject(page, harness, 'strip-project');
    await send(
      page,
      `Start a session CUSTEPS\nCUCALL start_session ${JSON.stringify({ initiation: 'user_asked', context: 'fresh', use_worktree: false, name: 'helper', title: 'Helper', prompt: 'Stand by', background: BRIEF })}`,
    );
    const child = childRow(page);
    await child.click();
    await holdOnApproval(page);
    await backToParent(page);

    const main = page.getByRole('main');
    const note = main.getByRole('textbox', { name: 'Denial note' });
    const fold = main.getByRole('button', { name: /^(Hide|Show) request from/ });
    await expect(fold).toBeVisible();
    await expect(note).toBeVisible();
    await fold.click();
    await expect(note).toHaveCount(0);
    await fold.click();
    await expect(note).toBeVisible();

    await strip(page).getByRole('button', { name: 'Open', exact: true }).click();
    await expect(child).toBeVisible();
    await expect(fold).toHaveCount(0);
    await backToParent(page);
    await main.locator('.needs-you-name').click();
    await expect(fold).toHaveCount(0);
  });
});

test.describe('an ACP agent’s form', () => {
  test.use({ harnesses: 'both', acp: { kimi: {} }, seed: { uiState: SYSTEM_THEME } });

  test('Submit sends what was typed, Decline and Cancel say so', async ({ page }) => {
    await pick(page, 'Kimi Code');
    const main = page.getByRole('main');
    const submit = main.getByRole('button', { name: 'Submit', exact: true });
    const ask = async (n: number) => {
      await send(page, `FORM ${n}`);
      await expect(submit).toBeVisible();
    };
    const answered = (text: RegExp) => expect.poll(() => main.innerText()).toMatch(text);
    await ask(1);
    const form = main.locator('.acp-form-card');
    await form.getByRole('radio', { name: 'production' }).click();
    await form.getByRole('radio', { name: 'Yes', exact: true }).click();
    await form.getByRole('textbox').fill('after lunch');
    await submit.click();
    await answered(/\[form: \{"action":"accept","content":\{[^}]*"env":"production"[^}]*\}/);
    await answered(/after lunch/);
    await ask(2);
    await main.getByRole('button', { name: 'Decline', exact: true }).click();
    await answered(/\[form: \{"action":"decline"/);
    await ask(3);
    await main.getByRole('button', { name: 'Cancel', exact: true }).click();
    await answered(/\[form: \{"action":"cancel"/);
  });
});
