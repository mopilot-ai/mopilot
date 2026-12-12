// The ways to a pull request's page (src/components/pages/pullRequest/openPage.ts): offered only for a GitHub link while the pages are on, from a chat's tracked pull request menu, and opening Code Review with it picked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement, act } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

let on = true;
installNativeStub({ flags: { isEnabled: (key: string) => key === 'shared.codeHost.pages' && on, onChanged: () => () => undefined } });
const routes: unknown[] = [];
stubStore({ navigate: (route: unknown) => void routes.push(route) });
const { openPullRequestPage, usePullRequestPages } = await import('../src/components/pages/pullRequest/openPage.ts');
const { useReview } = await import('../src/components/pages/review/state.ts');

const URL_ = 'https://github.com/acme/demo/pull/7';

test('opening a page picks the pull request in Code Review', () => {
  openPullRequestPage(URL_);
  assert.deepEqual(useReview.getState().selected, {
    number: 7,
    title: '',
    url: URL_,
    repository: { nameWithOwner: 'acme/demo', name: 'demo' },
    updatedAt: '',
  });
  assert.deepEqual(routes, [{ name: 'review' }]);
});

test('offered for a GitHub pull request while the pages are on, and for nothing else', async () => {
  let pageOf!: ReturnType<typeof usePullRequestPages>;
  const Probe = () => ((pageOf = usePullRequestPages()), null);
  const v = await render(createElement(Probe));
  for (const url of [null, undefined, '', 'https://gitlab.com/a/b/-/merge_requests/1', 'https://github.com/acme/demo/issues/7'])
    assert.equal(pageOf(url), null, String(url));
  routes.length = 0;
  await act(async () => pageOf(URL_)!());
  assert.equal(routes.length, 1);
  on = false;
  await v.unmount();
  const off = await render(createElement(Probe));
  assert.equal(pageOf(URL_), null);
  await off.unmount();
});
