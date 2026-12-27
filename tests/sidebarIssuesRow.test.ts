// The sidebar header menu lists the Issues page only while the code-host pages are on (src/components/sidebar/Sidebar.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installedNative } from '../src/lib/native.ts';
import { click, getState, update, reset, mountSidebar, byText, openHeaderMenu } from './support/shell-sidebar-kit.ts';

test('with the pages on, the header menu offers Issues', async () => {
  const api = installedNative() as any;
  const was = api.flags;
  reset();
  const view = await mountSidebar();
  assert.equal(
    [...(await openHeaderMenu(view)).querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Issues'),
    false,
    'off, the menu has no Issues',
  );
  await click(view.$('[data-menu] [data-close]'));
  api.flags = { isEnabled: (key: string) => key === 'shared.codeHost.pages', onChanged: () => () => undefined };
  try {
    await update({ ...getState() });
    await click(view.$('.sidebar-title'));
    await click(byText(view.$('[data-menu]'), 'button', 'Issues'));
    assert.deepEqual(getState().route, { name: 'issues' });
  } finally {
    api.flags = was;
    await view.unmount();
  }
});
