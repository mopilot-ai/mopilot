// Presses an item of the app's own menu by its label, as a click in the menu bar does.
import type { Harness } from './app';

/** Whether the menu has the item: one that has not is a spec's mistake, or a label that changed. */
export const pressMenu = (harness: Harness, label: string): Promise<boolean> =>
  harness.app.evaluate(({ Menu }, wanted) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((top) => top.submenu?.items ?? [])
      .find((i) => i.label === wanted);
    item?.click();
    return !!item;
  }, label);
