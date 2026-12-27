// Presses the controls of one page of MoPilot's Chrome extension: one line per result (a failure is noted and the sweep goes on), and what looks wrong on the page at a width.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

export class Sweep {
  readonly bad: string[] = [];
  constructor(readonly screen: string) {}

  /** One press and the check of what it did; what `act` returns is noted beside the verdict. */
  async press(control: string, act: () => Promise<unknown>) {
    try {
      const said = await act();
      this.line(control, 'works', said === undefined ? '' : String(said));
    } catch (error) {
      const plain = String((error as Error).message).replace(/\u001b\[[0-9;]*m/g, '');
      const why = plain
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 18)
        .join(' / ')
        .slice(0, 1_200);
      this.bad.push(`${control}: ${why}`);
      this.line(control, 'BAD', why);
    }
  }

  private line(control: string, verdict: string, note: string) {
    console.log(`@@ ${this.screen} | ${control} | ${verdict} | ${note.replace(/\s+/g, ' ')}`);
  }

  /** What looks wrong at this width: see `looks`. */
  async width(page: Page, state: string, width: number, height = 682) {
    await this.press(`looks right: ${state} at ${width}`, async () => {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      expect(await looks(page)).toEqual([]);
    });
  }

  done() {
    expect(this.bad, `${this.screen}: controls that do not work`).toEqual([]);
  }
}

/** Clipped labels without an ellipsis, text squeezed to a few letters a line, wrapped buttons, controls over each other, and sideways scrolling. */
export const looks = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (el as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true });
    };
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`scrolls sideways: ${root.scrollWidth} in ${root.clientWidth}`);
    for (const el of document.body.querySelectorAll('*')) {
      if (!seen(el) || el.closest('svg')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!own) continue;
      const css = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const text = (el.textContent ?? '').trim();
      const line = parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.4;
      if (
        css.overflowX !== 'visible' &&
        css.textOverflow !== 'ellipsis' &&
        !['auto', 'scroll'].includes(css.overflowX) &&
        el.scrollWidth > el.clientWidth + 1
      )
        out.push(`clipped: ${name(el)}`);
      if (text.length > 14 && css.display !== 'inline' && box.width < parseFloat(css.fontSize) * 6 && box.height > line * 2.5)
        out.push(`squeezed: ${name(el)}`);
      if (el.tagName === 'BUTTON' && css.flexDirection !== 'column' && text.length < 40 && box.height > line * 2.6)
        out.push(`wrapped button: ${name(el)}`);
      if (box.right > root.clientWidth + 1 || box.left < -1) out.push(`outside the window: ${name(el)}`);
    }
    const controls = [...document.querySelectorAll('button, input, select, textarea, a[href], summary')].filter(seen);
    const layer = (el: Element) => el.closest('.menu, .header-menu, .row-menu, .sidebar, .jump') ?? document.body;
    for (const [i, a] of controls.entries())
      for (const b of controls.slice(i + 1)) {
        if (a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue;
        const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        const w = Math.min(x.right, y.right) - Math.max(x.left, y.left);
        const h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
        if (w > 3 && h > 3) out.push(`over each other: ${name(a)} and ${name(b)}`);
      }
    return [...new Set(out)].slice(0, 12);
  });

/** Every text and shown control of a page: two of these that are the same mean a press changed nothing one can see. */
export const face = (page: Page): Promise<string> =>
  page.evaluate(() =>
    JSON.stringify([
      document.body.innerText,
      [...document.querySelectorAll('button, input, select')].map((el) => {
        const e = el as HTMLButtonElement;
        return [e.id, e.checkVisibility(), e.disabled, e.className];
      }),
    ]),
  );

/** Whether anything one can see changed within `ms` of a press (looked at every 40 ms). */
export async function answers(page: Page, act: () => Promise<unknown>, ms = 2_500): Promise<void> {
  const before = await face(page);
  await act();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await face(page)) !== before) return;
    await page.waitForTimeout(40);
  }
  throw new Error(`Nothing one can see changed within ${ms} ms of the press.`);
}

/** The tabs of that Chrome by address, those still loading too. */
export const tabs = (page: Page): Promise<string[]> =>
  page.evaluate(async () => (await (globalThis as any).chrome.tabs.query({})).map((t: any) => String(t.pendingUrl || t.url)));

/** In the page: the panel's requests go through this, and `__fail` makes the next one of a method fail, come late or come with another result. */
export const wrapRequests = () => {
  const w = globalThis as any;
  const real = w.chrome.runtime.sendMessage.bind(w.chrome.runtime);
  w.__fail = [];
  w.__asked = [];
  w.chrome.runtime.sendMessage = (m: any) => {
    if (m?.type === 'panel') w.__asked.push(m.method);
    const at = w.__fail.findIndex((f: any) => f.method === m?.method);
    if (at < 0) return real(m);
    const [f] = w.__fail.splice(at, 1);
    const { error, result } = f;
    return new Promise((r) => setTimeout(r, f.ms ?? 0)).then(() => (error || result ? { status: 'connected', error, result } : real(m)));
  };
};
type Fails = { method: string; error?: string; ms?: number; result?: object };
export const fail = (panel: Page, f: Fails, times = 1) =>
  panel.evaluate((x) => (globalThis as any).__fail.push(...x), Array<Fails>(times).fill(f));

/** The same from the page's next load on. */
export async function failOnLoad(panel: Page, f: Fails, times: number) {
  await panel.addInitScript(wrapRequests);
  await panel.addInitScript((x) => (globalThis as any).__fail.push(...x), Array<Fails>(times).fill(f));
}

/** Whether it is in front of everything else, so that a person sees it. */
export const onTop = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate((q) => {
    const el = document.querySelector(q);
    const r = el?.getBoundingClientRect();
    if (!el || !r || !r.width || !r.height) return false;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12));
    return !!top && (el.contains(top) || top.contains(el));
  }, selector);

/** A weekly Codex automation, due days away: it never runs while the panel is looked at. */
export function weeklyTask(codexHome: string) {
  const dir = path.join(codexHome, 'automations', 'weekly-report');
  fs.mkdirSync(dir, { recursive: true });
  const day = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][(new Date().getDay() + 3) % 7];
  const task = ['version = 1', 'id = "weekly-report"', 'kind = "cron"', 'name = "Weekly report"', 'prompt = "Write the report"'];
  const rule = ['status = "ACTIVE"', `rrule = "FREQ=WEEKLY;BYDAY=${day};BYHOUR=9;BYMINUTE=0"`, `updated_at = ${Date.now()}`, ''];
  fs.writeFileSync(path.join(dir, 'automation.toml'), [...task, ...rule].join('\n'));
}
