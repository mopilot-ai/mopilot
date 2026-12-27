// What the side pane's sweep journeys share: a repository with awkward names, and a layout audit of one pane.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, type Harness } from './app';
import { addProject } from './addProject';

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

export const LONG = 'a-very-long-file-name-that-nobody-would-type-but-somebody-generated-for-a-fixture-case.component.test.ts';

/** A project with a remote of its own on disk, one commit, then a modified, a deleted, a new, a long and a binary file. */
export async function addSweepProject(h: Harness, dirty = true) {
  const work = path.join(h.dir, 'home', 'work');
  const repo = path.join(work, 'demo');
  const remote = path.join(work, 'demo.git');
  fs.mkdirSync(path.join(repo, 'src', 'deeply', 'nested', 'folder'), { recursive: true });
  git(work, 'init', '-q', '--bare', '-b', 'main', remote);
  fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n\nsee src\n');
  fs.writeFileSync(path.join(repo, 'gone.txt'), 'bye\n');
  fs.writeFileSync(path.join(repo, 'src', 'main.ts'), 'export const a = 1;\nexport const b = 2;\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'e2e');
  git(repo, 'config', 'user.email', 'e2e@example.com');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');
  if (dirty) {
    fs.writeFileSync(path.join(repo, 'src', 'main.ts'), 'export const a = 1;\nexport const b = 3;\n');
    fs.rmSync(path.join(repo, 'gone.txt'));
    fs.writeFileSync(path.join(repo, 'src', 'deeply', 'nested', 'folder', LONG), 'export {};\n');
    fs.writeFileSync(path.join(repo, 'new file with spaces.txt'), 'one\ntwo\n');
    fs.writeFileSync(path.join(repo, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
  }
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await addProject(h.page, 'demo');
  return { repo, remote, work };
}

export async function chat(page: Page, text = 'hello there') {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(text, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
}

/** Text squeezed to a few letters a line, clipped text, narrow fields, controls outside their pane or on top of each other. */
export function audit(page: Page, root: string) {
  return page
    .locator(root)
    .first()
    .evaluate((el) => {
      const out: string[] = [];
      const outer = el.getBoundingClientRect();
      const label = (n: Element) =>
        `${n.tagName.toLowerCase()}.${String(n.getAttribute('class') ?? '').split(' ')[0]} "${(n.getAttribute('aria-label') ?? n.textContent ?? '').trim().slice(0, 30)}"`;
      const shown = (n: Element) => {
        const r = n.getBoundingClientRect();
        const cs = getComputedStyle(n);
        if (!(r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.opacity !== '0')) return false;
        // scrolled out of a list or a scroller is out of sight, not on top of anything
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        for (let p = n.parentElement; p && p !== el; p = p.parentElement) {
          if (getComputedStyle(p).overflowY === 'visible') continue;
          const c = p.getBoundingClientRect();
          if (x < c.left || x > c.right || y < c.top || y > c.bottom) return false;
        }
        return true;
      };
      const scrolls = (n: Element) => {
        for (let p: Element | null = n; p && p !== el; p = p.parentElement) {
          if (['auto', 'scroll'].includes(getComputedStyle(p).overflowX)) return true;
        }
        return false;
      };
      for (const n of el.querySelectorAll<HTMLElement>('*')) {
        if (!shown(n) || n.closest('.xterm, .cm-editor, pre, code, table')) continue;
        const r = n.getBoundingClientRect();
        const cs = getComputedStyle(n);
        const field = n.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])');
        if (field && r.width < 90) out.push(`narrow field ${Math.round(r.width)}px ${label(n)}`);
        const own = [...n.childNodes]
          .filter((c) => c.nodeType === 3)
          .map((c) => c.textContent!.trim())
          .join('');
        if (own.length > 6) {
          const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
          if (r.width < 90 && r.height > line * 2.5) out.push(`squeezed ${Math.round(r.width)}px ${label(n)}`);
          if (cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && n.scrollWidth > n.clientWidth + 1)
            out.push(`clipped ${label(n)}`);
        }
        if (n.matches('button, input, select, a[href]') && !scrolls(n) && (r.right > outer.right + 1 || r.left < outer.left - 1))
          out.push(`outside the pane by ${Math.round(Math.max(r.right - outer.right, outer.left - r.left))}px ${label(n)}`);
      }
      const controls = [...el.querySelectorAll('button, input, select')].filter(shown);
      for (let i = 0; i < controls.length; i++)
        for (let j = i + 1; j < controls.length; j++) {
          const a = controls[i];
          const b = controls[j];
          if (a.contains(b) || b.contains(a)) continue;
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (w > 4 && h > 4) out.push(`overlap ${label(a)} with ${label(b)}`);
        }
      return [...new Set(out)].slice(0, 25);
    });
}

/** The audit at the smallest window and a wide one, said in the log and held to nothing wrong. */
export async function auditSizes(page: Page, root: string, name: string) {
  for (const [width, height] of [
    [1024, 682],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const found = await audit(page, root);
    if (found.length) console.log(`AUDIT ${name} ${width}: ${found.join(' | ')}`);
    expect.soft(found, `${name} at ${width}`).toEqual([]);
  }
}

/** Every page error and console error from here on, to be asserted empty. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text().slice(0, 200)}`));
  return errors;
}
