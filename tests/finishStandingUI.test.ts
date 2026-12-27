// The finish button's standing: its label and menu for each state of the branch, what comes after everything is committed, and when the state is read again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { file, mount, PR, repo, world } from './support/finish-button-ui.ts';
import { click, type, press, flush } from './support/shell-chrome-kit.ts';

test('the label follows the standing, and the other choices are in the menu', async () => {
  const cases: [object, object, string, string[]][] = [
    [{}, {}, 'Commit', ['Commit and push']],
    [{ upstream: 'origin/feat' }, {}, 'Commit and push', ['Commit']],
    [{ upstream: 'origin/feat', behind: 1 }, {}, 'Commit', ['Commit and push', 'Pull']],
    [{ branch: 'main', upstream: 'origin/main' }, {}, 'Commit', ['Commit and push']],
    [{ hasRemote: false }, {}, 'Commit', []],
  ];
  for (const [state, over, label, menu] of cases) {
    const v = await mount(state, over);
    assert.equal(v.label(), label, JSON.stringify(state));
    assert.deepEqual(v.more() ? await v.menu() : [], menu, JSON.stringify(state));
    await v.unmount();
  }
  // two of three files ticked: the label says how many go in
  const some = await mount({ upstream: 'origin/feat' }, { files: [file('a'), file('b'), file('c')] });
  await click(some.host.querySelectorAll('.cp-file-pick')[2]);
  assert.equal(some.label(), 'Commit and push 2 of 3');
  await some.unmount();
  // nothing ticked: what waits to be pushed, then the pull request, then its page, or a pull
  for (const [state, pr, label] of [
    [{ upstream: 'origin/feat', ahead: 1 }, null, 'Push'],
    [{ upstream: 'origin/feat' }, null, 'Create PR'],
    [{ upstream: 'origin/feat' }, PR, 'View PR'],
    [{ upstream: 'origin/feat', behind: 2 }, null, 'Pull'],
    [{ upstream: 'origin/feat', behind: 2, ahead: 1 }, null, 'Pull'],
  ] as const) {
    const v = await mount(state, { pr, files: [file('a')] });
    await click(v.host.querySelector('.cp-file-pick'));
    assert.equal(v.label(), label, label);
    await v.unmount();
  }
  // another branch's pull request is not this branch's View PR
  const other = await mount(
    { upstream: 'origin/feat' },
    { pr: { ...PR, pr: { state: 'OPEN', headRefName: 'other' } }, files: [file('a')] },
  );
  await click(other.host.querySelector('.cp-file-pick'));
  assert.equal(other.label(), 'Create PR');
  await other.unmount();
  // a standing that cannot be read leaves a plain Commit; so does a detached head
  for (const raw of [new Error('git is gone'), null]) {
    const v = await mount(null, { raw });
    assert.equal(v.label(), 'Commit');
    assert.equal(v.main().disabled, false);
    await click(v.host.querySelector('.cp-file-pick'));
    await click(v.host.querySelectorAll('.cp-file-pick')[1]);
    // every file unticked: nothing to commit, and nothing else to offer
    assert.equal(v.label(), 'Commit 0 of 2');
    assert.equal(v.main().disabled, true);
    await type(v.input(), 'typed');
    await press(v.input(), 'Enter');
    assert.deepEqual(world.log, []);
    await v.unmount();
  }
});

test('once everything is committed the button stays for what comes after, with no message to type', async () => {
  const v = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [] });
  assert.equal(v.label(), 'Push');
  assert.equal(v.input(), null);
  world.step = async () => ((world.repo = repo({ upstream: 'origin/feat' })), { ok: true });
  await click(v.main());
  await flush();
  assert.deepEqual(world.log, ['push:feat']);
  assert.equal(v.label(), 'Create PR');
  await v.unmount();
  // a push that fails says why, here too
  const failed = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [] });
  world.step = async () => ({ ok: false, text: 'Couldn’t push feat: no route to host' });
  await click(failed.main());
  await flush();
  assert.equal(failed.host.querySelector('[role=alert]')?.textContent, 'Couldn’t push feat: no route to host');
  await failed.unmount();
  // nothing committed that is not pushed, no branch to open a pull request from, or no repository: no footer
  for (const over of [{ raw: repo({ branch: 'main', upstream: 'origin/main' }) }, { raw: repo({ hasRemote: false }) }, { raw: null }]) {
    const none = await mount(null, { ...over, files: [] });
    assert.equal(none.host.querySelector('.cp-commit'), null);
    await none.unmount();
  }
});

test('the standing is read again as the chat’s turns start and end, and when the window is back', async () => {
  const v = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [] });
  const turn = async (runtime: { turns: unknown[]; activeTurnId: string | null }) => {
    world.runtime = { c1: runtime };
    await act(async () => world.heard.forEach((cb) => cb()));
    await flush();
  };
  await turn({ turns: [{}], activeTurnId: 't1' });
  assert.equal(v.label(), 'Push');
  // the agent pushed in its turn
  world.repo = repo({ upstream: 'origin/feat' });
  await turn({ turns: [{}], activeTurnId: null });
  assert.equal(v.label(), 'Create PR');
  // a colleague pushed, and a fetch in a terminal brought the news
  world.repo = repo({ upstream: 'origin/feat', behind: 1 });
  await act(async () => window.dispatchEvent(new Event('focus')));
  await flush();
  assert.equal(v.label(), 'Pull');
  await v.unmount();
});
