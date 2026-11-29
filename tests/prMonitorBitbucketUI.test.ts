// The PR rows for a Bitbucket Cloud pull request: its #number, Bitbucket in its links and menus, and the token in Settings as what the monitor needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fx, base, pr, mount, rows, rowLink, rowText, openMenu, menuItem, prNumber } from './support/pr-monitor-ui.ts';
import { prLabel } from '../src/components/thread/usePrMonitor.ts';

const bb = 'https://bitbucket.org/acme/app/pull-requests/7';

test('a tracked Bitbucket pull request shows #7, opens on Bitbucket and names the token it needs', async () => {
  fx.stored = base({ url: bb, pr: pr() });
  const f = await mount();
  try {
    const [own] = rows(f.host);
    assert.match(rowText(own)!, /^#7/);
    assert.equal(rowLink(own).getAttribute('aria-label'), 'Open pull request #7 on Bitbucket');
    await openMenu(f.host);
    assert.ok(menuItem(f.host, 'Open on Bitbucket'));
    assert.ok([...f.host.querySelectorAll('*')].some((e) => e.textContent === 'Requires a Bitbucket token (Settings → Connectors)'));
  } finally {
    await f.close();
    fx.stored = null;
  }
  assert.equal(prNumber(bb), '7');
  assert.equal(prLabel(bb), '#7');
});
