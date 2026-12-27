// Notes on a picture: an agent's image gets pins and a box that reach the agent as a marked copy and a list, and a video's frame the same.
import fs from 'node:fs';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const chart =
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="450" height="600" fill="#ffffff"/><rect x="450" width="450" height="600" fill="#101418"/><g stroke="#f5b66b" stroke-width="12">' +
  Array.from({ length: 20 }, (_, i) => `<line x1="${i * 47}" y1="0" x2="${900 - i * 31}" y2="600"/>`).join('') +
  '</g></svg>';

test.use({ harnesses: 'none', acp: { kimi: { resume: true, image: true } }, seed: { uiState: SYSTEM_THEME } });

/** The prompts the agent got that carry a list of notes (a title or a probe prompt does not). */
const noted = (log: any[]) =>
  log.filter((l) => l.kind === 'in' && l.msg.method === 'session/prompt' && JSON.stringify(l).includes('Notes on chart.svg'));

test('pins and a box on an agent image go to the message and on to the agent', async ({ page, harness }) => {
  const file = path.join(harness.dir, 'chart.svg');
  fs.writeFileSync(file, chart);
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await box.fill(`![chart](<${file}>)`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const image = page.locator('.assistant-message img.zoomable-image');
  const loaded = (img: Locator) => expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(900);
  await loaded(image);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await box.fill('Please look at this');

  await image.click();
  await shootBoth(page, harness.app, 'notes-preview');
  await page.getByRole('button', { name: 'Add notes' }).click();
  const editor = page.getByRole('dialog', { name: 'Notes on chart.svg' });
  const surface = editor.locator('.picture-notes-surface');
  // it has its picture's size, and the picture loads once more after the theme has changed for the screenshots
  await loaded(surface.locator('img'));
  const size = (await surface.boundingBox())!;
  const at = (x: number, y: number) => ({ x: size.x + size.width * x, y: size.y + size.height * y });
  const click = async (x: number, y: number) => page.mouse.click(at(x, y).x, at(x, y).y);
  await click(0.2, 0.3);
  await page.keyboard.type('Axis is missing');
  await click(0.75, 0.25);
  await page.keyboard.type('Remove this');
  await page.mouse.move(at(0.35, 0.55).x, at(0.35, 0.55).y);
  await page.mouse.down();
  await page.mouse.move(at(0.65, 0.85).x, at(0.65, 0.85).y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.type('Crowded here');
  const marks = editor.locator('.picture-note-mark');
  await expect(marks).toHaveCount(3);

  // move the first pin by dragging it, then by a key
  const before = (await marks.nth(0).boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(at(0.3, 0.2).x, at(0.3, 0.2).y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await marks.nth(0).boundingBox())!.x).toBeGreaterThan(before.x + 10);
  // delete the second pin from the keyboard, and take that back
  await marks.nth(1).focus();
  await page.keyboard.press('Delete');
  await expect(marks).toHaveCount(2);
  await editor.getByRole('button', { name: 'Undo' }).click();
  await expect(marks).toHaveCount(3);
  await editor.getByRole('button', { name: 'Delete note 2' }).click();
  await expect(marks).toHaveCount(2);
  // the toolbar's Add pin, Add box and Redo, and the undo chord
  await editor.getByRole('button', { name: 'Add pin' }).click();
  await expect(marks).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(marks).toHaveCount(2);
  await editor.getByRole('button', { name: 'Redo' }).click();
  await expect(marks).toHaveCount(3);
  await editor.getByRole('button', { name: 'Undo' }).click();
  await editor.getByRole('button', { name: 'Add box' }).click();
  await expect(marks).toHaveCount(3);
  await editor.getByRole('button', { name: 'Undo' }).click();
  await expect(marks).toHaveCount(2);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.getByRole('button', { name: 'Keep editing' }).click();
  await expect(marks).toHaveCount(2);
  // the places hold when the window changes size
  const share = async () => {
    const m = (await marks.nth(0).boundingBox())!;
    const s = (await surface.boundingBox())!;
    return Math.round(((m.x + m.width / 2 - s.x) / s.width) * 100);
  };
  const placed = await share();
  await page.setViewportSize({ width: 1024, height: 700 });
  await expect.poll(share).toBe(placed);
  await page.keyboard.press('Escape');
  await expect(editor.getByText('Discard your notes?')).toBeVisible();
  await page.keyboard.press('Escape');
  await shootBoth(page, harness.app, 'notes-editor');

  await editor.getByRole('button', { name: 'Add to message' }).click();
  await expect(page.locator('.picture-notes')).toHaveCount(0);
  await expect(page.locator('.lightbox')).toHaveCount(0);
  await expect(box).toContainText('Please look at this');
  await expect(box).toContainText('Notes on chart.svg:');
  // the message box draws the numbered list itself, so its numbers are not in its text
  await expect(box.locator('li')).toHaveCount(2);
  await expect(box.locator('li').nth(1)).toContainText('Box: Crowded here');
  // nothing was sent by itself
  expect(noted(harness.acpLog('kimi'))).toHaveLength(0);
  await shootBoth(page, harness.app, 'notes-in-message');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const got = () => noted(harness.acpLog('kimi')).find((l) => l.msg.params.prompt.some((b: any) => b.type === 'image'));
  await expect.poll(() => !!got()).toBe(true);
  const blocks = got().msg.params.prompt;
  const text = blocks.map((b: any) => b.text ?? '').join('\n');
  expect(text).toContain('Please look at this\nNotes on chart.svg:\n1. Pin: Axis is missing\n2. Box: Crowded here');
  const sent = blocks.find((b: any) => b.type === 'image');
  expect(sent.mimeType).toBe('image/png');
  const png = Buffer.from(sent.data, 'base64');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([900, 600]);
  expect(fs.readFileSync(file, 'utf8')).toBe(chart);
});

test('a paused video frame gets a note with its time', async ({ page, harness }) => {
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(box).toBeVisible();
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((r) => (recorder.onstop = r));
    recorder.start();
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = i % 2 ? '#2fb36b' : '#3a7ff7';
      ctx.fillRect(0, 0, 320, 180);
      await new Promise((r) => setTimeout(r, 40));
    }
    recorder.stop();
    await stopped;
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
  const file = path.join(harness.dir, 'clip.webm');
  fs.writeFileSync(file, Buffer.from(bytes));
  await box.fill(`[Open clip](<${file}>)`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.assistant-message').getByRole('link', { name: 'Open clip' }).click();
  const add = page.locator('.file-media-preview').getByRole('button', { name: 'Add notes' });
  await expect(add).toBeVisible();
  await shootBoth(page, harness.app, 'notes-video');
  await add.click();
  await page.getByRole('button', { name: 'Add pin' }).click();
  await page.getByRole('button', { name: 'Add to message' }).click();
  await expect(box).toContainText('Notes on clip.webm at 0:00:');
  await expect(page.locator('.attachment.image img[alt="Notes \u00b7 clip.webm"]')).toBeVisible();
});
