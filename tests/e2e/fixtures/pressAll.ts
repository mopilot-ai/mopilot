// Presses every button of one surface, then what each press reveals, and names the presses that changed nothing.
import type { Page } from '@playwright/test';

const PRESSABLE = 'button, summary, [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], input[type="checkbox"]';

export type Surface = {
  /** Puts the surface back as it first looks. */
  reset: () => Promise<unknown>;
  /** Where its controls are. Dialogs and menus it opens are looked at too. */
  root?: string;
  /** Names of controls that leave the surface (or are pressed elsewhere). */
  skip?: RegExp;
  depth?: number;
};

const controls = (page: Page, root: string) =>
  page.locator(`:is(${root}, [role="dialog"], [role="menu"]) :is(${PRESSABLE}):visible:not(:disabled)`);

async function names(page: Page, root: string) {
  return controls(page, root).evaluateAll((els) =>
    els.map((el) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.tagName).replace(/\s+/g, ' ').trim()),
  );
}

/** Text fields get something in them, so a Save next to them can be pressed. */
async function fillEmpty(page: Page, root: string) {
  const fields = page.locator(
    `:is(${root}, [role="dialog"]) :is(input:not([type]), input[type="text"], input[type="search"], textarea):visible:not(:disabled):not([readonly])`,
  );
  for (let i = 0; i < (await fields.count()); i++) {
    const field = fields.nth(i);
    if (!(await field.inputValue().catch(() => 'x'))) await field.fill('Call Dana').catch(() => {});
  }
}

const look = (page: Page) => page.locator('body').ariaSnapshot();

export async function pressAll(page: Page, { reset, root = 'main', skip, depth = 3 }: Surface) {
  const dead: string[] = [];
  const pressed = new Set<string>();
  const seen = new Set<string>();
  // each path is a list of [index, name] to press in turn from a fresh surface
  const queue: [number, string][][] = [];
  await reset();
  (await names(page, root)).forEach((name, i) => {
    seen.add(name);
    queue.push([[i, name]]);
  });
  // the queue grows as presses reveal more; its length is the walk's end, and 160 presses bound a surface
  while (queue.length && pressed.size < 160) {
    const path = queue.shift()!;
    await reset();
    let before = '';
    let known: string[] = [];
    let ok = true;
    for (const [index, name] of path) {
      await fillEmpty(page, root);
      known = await names(page, root);
      const at = known[index] === name ? index : known.indexOf(name);
      if (at < 0 || skip?.test(name)) {
        ok = false;
        break;
      }
      before = await look(page);
      ok = await controls(page, root)
        .nth(at)
        .click({ timeout: 3000 })
        .then(
          () => true,
          () => false,
        );
      if (!ok) break;
      await page.waitForTimeout(150);
    }
    if (!ok) continue;
    const label = path.map((p) => p[1]).join(' > ');
    pressed.add(label);
    if ((await look(page)) === before) {
      await page.waitForTimeout(1200);
      if ((await look(page)) === before) dead.push(label);
    }
    if (path.length < depth) {
      const after = await names(page, root);
      after.forEach((name, i) => {
        // only what this press brought up, once
        if (known.includes(name) || seen.has(name)) return;
        seen.add(name);
        queue.push([...path, [i, name]]);
      });
    }
    await page.keyboard.press('Escape').catch(() => {});
  }
  return { dead, pressed: [...pressed] };
}
