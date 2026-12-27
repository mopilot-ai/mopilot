// Chats working side by side keep their places while output arrives; a turn starting or ending moves its chat.
// e2e-covers: src/lib/chatActivity.ts src/store/notifications.ts
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

const [first, second] = [1, 2].map((i) => `019c0000-0000-7000-8000-00000000000${i}`);

test.use({
  harnesses: 'codex',
  seed: {
    codexThreads: [
      { id: first, name: 'First chat', cwd: 'work/order', turns: ['Ready'] },
      { id: second, name: 'Second chat', cwd: 'work/order', turns: ['Ready'] },
    ],
    files: ({ home, userData }) => {
      const folder = path.join(home, 'work', 'order');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(userData, 'projects.json'), JSON.stringify({ projects: [{ id: 'order', name: 'order', path: folder }] }));
    },
  },
});

test('output in a running chat does not move it above a chat started later', async ({ page, harness }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  const sidebar = page.getByRole('complementary');
  const row = (id: string) => sidebar.locator(`.project-group [data-sidebar-chat="${id}"]`);
  const order = () =>
    sidebar.locator('.project-group [data-sidebar-chat]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-sidebar-chat')));
  const send = async (id: string, text: string) => {
    await row(id).click();
    // the row is marked at once and the chat is drawn after it (src/lib/shownThread.ts): until then the message field is the last chat's
    await expect(page.locator(`.thread-view[data-thread-id="${id}"]`)).toBeVisible();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(`fake-codex: ${text}`, { exact: true })).toBeVisible();
  };

  await send(first, 'SLOW ITEMS one');
  await send(second, 'SLOW two');
  await expect.poll(order).toEqual([second, first]);

  // the first chat, still running, writes another message while the second one is open
  const signal = path.join(harness.dir, 'fake-codex.jsonl.item');
  fs.writeFileSync(signal, '');
  await expect.poll(() => fs.existsSync(signal)).toBe(false);
  await row(first).click();
  await expect(page.getByText('fake-codex: more output', { exact: true })).toBeVisible();
  await expect.poll(order).toEqual([second, first]);
  await page.screenshot({ path: testInfo.outputPath('turn-order-output.png') });

  // its turn ending is a turn edge: it moves to the top
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(order).toEqual([first, second]);
  expect(harness.codexLog().some((e) => e.method === 'turn/interrupt')).toBe(true);
});
