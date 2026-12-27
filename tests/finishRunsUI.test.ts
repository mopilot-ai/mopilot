// A finish run while the person does something else (src/components/panels/finishRuns.ts, useFinish.ts): it goes on when they leave the pane and its end is there when they come back, a branch switched elsewhere stops it, and a message they begin themselves takes over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, act } from 'react';
import { file, mount, Pane, repo, toasts, world } from './support/finish-button-ui.ts';
import { render, click, type, press, flush, byText } from './support/shell-chrome-kit.ts';
import { deferred } from './support/async-scenarios.ts';

const files = [file('src/a.ts'), file('src/b.ts')];
const back = () => render(createElement(Pane, { files }));
const progress = (host: Element) => [...host.querySelectorAll('[aria-label=Progress] li')].map((e) => e.textContent);
const alert = (host: Element) => host.querySelector('[role=alert]')?.textContent ?? null;
const button = (host: Element) => host.querySelector('.cp-commit button') as HTMLButtonElement;

test('a run goes on when the person leaves the pane, and says what it did', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  const gate = deferred<any>();
  world.write = () => gate.promise;
  await click(v.main());
  await v.unmount();
  await act(async () => gate.resolve('Written meanwhile'));
  await flush();
  assert.deepEqual(world.log, ['write:commit:true', 'commit:Written meanwhile', 'push:feat']);
  assert.deepEqual(toasts, [
    ['Committed changes', 'success'],
    ['Pushed', 'success'],
  ]);
});

test('the pane opened again shows the run going on, then its failure, once', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  const push = deferred<any>();
  world.step = () => push.promise;
  await type(v.input(), 'm');
  await click(v.main());
  await v.unmount();
  const during = await back();
  await flush();
  assert.deepEqual(progress(during.host), ['Commit', 'Push']);
  assert.equal(button(during.host).disabled, true, 'one run at a time in a folder');
  await during.unmount();
  toasts.length = 0;
  await act(async () => push.resolve({ ok: false, rejected: true, text: '' }));
  await flush();
  assert.deepEqual(toasts, [['Push rejected: the remote has newer commits.', 'error']], 'said in passing: no pane shows it');
  const after = await back();
  await flush();
  assert.match(alert(after.host) ?? '', /Push rejected/);
  // two panes on one folder show the same, and it is there until the last of them closes
  const second = await back();
  await flush();
  await after.unmount();
  assert.match(alert(second.host) ?? '', /Push rejected/);
  await second.unmount();
  const seen = await back();
  await flush();
  assert.equal(alert(seen.host), null);
  await seen.unmount();
});

test('a run commits what is ticked by then, also after the person left the pane and came back to untick a file', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  const gate = deferred<any>();
  world.write = () => gate.promise;
  const taken: unknown[] = [];
  world.commit = async (_m, picked) => (taken.push(picked && picked.map((f: any) => f.path)), { ok: true, stdout: '', stderr: '' });
  await click(v.main());
  await v.unmount();
  const again = await back();
  await click(again.host.querySelectorAll('.cp-file-pick')[1]);
  await act(async () => gate.resolve('Written'));
  await flush();
  assert.deepEqual(taken, [['src/a.ts']]);
  await again.unmount();
  // the pane opened later still shows what was left out
  const later = await back();
  assert.equal((later.host.querySelectorAll('.cp-file-pick')[1] as HTMLInputElement).checked, false);
  await later.unmount();
});

test('two panes on one folder show one draft: what is typed in either is what a click in the other commits', async () => {
  const one = await mount({});
  const two = await back();
  await flush();
  await type(two.host.querySelector('.cp-commit input'), 'Typed there');
  assert.equal(one.input().value, 'Typed there');
  await click(one.main());
  assert.deepEqual(world.log, ['commit:Typed there']);
  assert.equal((two.host.querySelector('.cp-commit input') as HTMLInputElement).value, '');
  // and a message begun in the other pane while one is written stops the run just the same
  const gate = deferred<any>();
  world.write = () => gate.promise;
  await click(one.main());
  await type(two.host.querySelector('.cp-commit input'), 'Mine');
  await act(async () => gate.resolve('Written'));
  await flush();
  assert.deepEqual(world.log, ['commit:Typed there', 'write:commit:true']);
  assert.equal(one.input().value, 'Mine');
  await one.unmount();
  await two.unmount();
});

test('every failure has its words for a person looking at something else', async () => {
  for (const [step, commit, said] of [
    [{ ok: false, text: '', hook: '2 tests failed' }, null, 'A git hook stopped the push'],
    [{ ok: false, text: 'Couldn’t push feat: denied' }, null, 'Couldn’t push feat: denied'],
    [null, new Error('git is gone'), 'git is gone'],
  ] as const) {
    const v = await mount({ upstream: 'origin/feat' });
    const gate = deferred<any>();
    world.commit = async () => (await gate.promise, commit ? Promise.reject(commit) : { ok: true, stdout: '', stderr: '' });
    if (step) world.step = async () => step;
    await type(v.input(), 'm');
    await click(v.main());
    await v.unmount();
    await act(async () => gate.resolve(null));
    await flush();
    assert.deepEqual(toasts.at(-1), [said, 'error']);
    await (await back()).unmount();
  }
});

test('a branch switched elsewhere stops the run before anything is done, and the pane shows the new standing', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  await type(v.input(), 'm');
  world.repo = repo({ branch: 'main', upstream: 'origin/main' });
  await click(v.main());
  assert.deepEqual(world.log, []);
  assert.deepEqual(toasts, [['This folder is on main now. Check, then try again.', 'error']]);
  assert.match(v.host.textContent ?? '', /On main: commit on a new branch/);
  world.repo = null;
  await click(v.main());
  assert.deepEqual(toasts.at(-1), ['This folder is not on a branch now.', 'error']);
  assert.deepEqual(world.log, []);
  await v.unmount();
  // also while the message was being written: it stays in the field
  const written = await mount({ upstream: 'origin/feat' });
  world.write = async () => ((world.repo = repo({ branch: 'other' })), 'Written');
  await click(written.main());
  assert.deepEqual(world.log, ['write:commit:true']);
  assert.equal(written.input().value, 'Written');
  assert.deepEqual(toasts, [['This folder is on other now. Check, then try again.', 'error']]);
  await written.unmount();
  // a standing that cannot be read again stops it too
  const lost = await mount({ upstream: 'origin/feat' });
  await type(lost.input(), 'm');
  world.repo = new Error('gone');
  await click(lost.main());
  assert.deepEqual([world.log, toasts], [[], [['Couldn’t read the branch. Try again.', 'error']]]);
  await lost.unmount();
});

test('a click made before the standing was read still gets its new branch; one never read is a plain commit', async () => {
  const v = await mount({ branch: 'main', upstream: 'origin/main' });
  await v.unmount();
  world.log.length = 0;
  world.standing.push(() => new Promise(() => {}));
  const early = await back();
  await type(early.host.querySelector('.cp-commit input'), 'Early words');
  await click(button(early.host));
  assert.deepEqual(world.log, ['branch:early-words', 'commit:Early words']);
  await early.unmount();
  const unread = await mount(null, { raw: new Error('no git') });
  await type(unread.input(), 'm');
  await click(unread.main());
  assert.deepEqual(world.log, ['commit:m']);
  await unread.unmount();
});

test('a message the person begins while one is being written waits for their own click, never half of it', async () => {
  const v = await mount({});
  const gate = deferred<any>();
  world.write = () => gate.promise;
  await click(v.main());
  assert.deepEqual(progress(v.host), ['Writing the message']);
  await type(v.input(), 'My o');
  assert.deepEqual([progress(v.host), v.main().disabled], [[], false], 'the button is theirs again at once');
  await act(async () => gate.resolve('Written'));
  await flush();
  assert.deepEqual([v.input().value, world.log], ['My o', ['write:commit:true']]);
  await type(v.input(), 'My own');
  // words typed while a commit is made are the next commit's
  const commit = deferred<any>();
  world.commit = () => commit.promise;
  await press(v.input(), 'Enter');
  await type(v.input(), 'Next');
  await act(async () => commit.resolve({ ok: true, stdout: '', stderr: '' }));
  await flush();
  assert.deepEqual(world.log, ['write:commit:true', 'commit:My own']);
  assert.equal(v.input().value, 'Next');
  await v.unmount();
});

test('Dismiss clears the card for good', async () => {
  const v = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [] });
  world.step = async () => ({ ok: false, rejected: true, text: '' });
  await click(v.main());
  await click(byText(v.host, 'Dismiss'));
  assert.equal(alert(v.host), null);
  await v.unmount();
});
