// The PR rows for a GitLab merge request: its !number, GitLab in its links and menus, and glab as the sign-in the monitor needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fx, base, pr, mount, rows, rowLink, rowText, rightClick, parent, menuItem, openMenu, prNumber } from './support/pr-monitor-ui.ts';
import { prLabel } from '../src/components/thread/usePrMonitor.ts';

const lab = 'https://gitlab.com/grp/sub/app/-/merge_requests/7';

test('a tracked merge request shows !7, opens on GitLab and names glab as the sign-in it needs', async () => {
  fx.stored = base({
    url: lab,
    pr: pr({ parents: [parent(5, { url: 'https://gitlab.com/grp/sub/app/-/merge_requests/5' })] }),
  });
  const f = await mount();
  try {
    const [own, parentRow] = rows(f.host).sort((a, b) => Number(!!b.dataset.tracked) - Number(!!a.dataset.tracked));
    assert.match(rowText(own)!, /^!7/);
    assert.equal(rowLink(own).getAttribute('aria-label'), 'Open pull request !7 on GitLab');
    assert.equal(rowLink(parentRow).getAttribute('aria-label'), 'Open pull request !5 on GitLab');
    await openMenu(f.host);
    assert.ok(menuItem(f.host, 'Open on GitLab'));
    assert.ok([...f.host.querySelectorAll('*')].some((e) => e.textContent === 'Requires GitLab CLI (glab) sign-in'));
    await rightClick(parentRow);
    assert.ok(menuItem(f.host, 'Open on GitLab'));
  } finally {
    await f.close();
    fx.stored = null;
  }
});

test('a merge request’s number and label come from its link', () => {
  assert.equal(prNumber(lab), '7');
  assert.equal(prLabel(lab), '!7');
  assert.equal(prLabel('https://github.com/o/r/pull/12'), '#12');
  assert.equal(prNumber('https://gitlab.com/a/b/-/issues/7'), '');
});
