// The Changes pane's one finish button: its label for each standing and its menu, a message written when none was typed (and its fallback), a new branch on the default branch, visible progress, a failed hook with Fix in chat, a rejected push with Pull, one run on a double click, and a file unticked while the message was written staying out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, act } from 'react';
import {
  CommitBox,
  file,
  mount,
  PR,
  repo,
  resetNewBranchChoices,
  sent,
  toasts,
  useCommitDraft,
  world,
} from './support/finish-button-ui.ts';
import { render, click, type, press, flush, byText, maybeText } from './support/shell-chrome-kit.ts';
import { deferred } from './support/async-scenarios.ts';

test('an empty message is written from the ticked files, shown, and committed; a typed one is committed as typed', async () => {
  const v = await mount({});
  await click(v.main());
  assert.deepEqual(world.log, ['write:commit:true', 'commit:Add the finish button']);
  assert.deepEqual(toasts.at(-1), ['Committed changes', 'success']);
  assert.equal(v.input().value, '', 'a commit clears the message');
  world.log.length = 0;
  await type(v.input(), '  my words  ');
  await click(v.main());
  assert.deepEqual(world.log, ['commit:my words']);
  await v.unmount();
});

test('a message that could not be written is the files’ own subject, and Enter commits only a typed message', async () => {
  for (const write of [async () => null, async () => Promise.reject(new Error('limit'))]) {
    const v = await mount({}, { files: [file('src/a.ts', { isNew: true })] });
    world.write = write;
    await click(v.main());
    assert.deepEqual(world.log, ['write:commit:true', 'commit:Add a.ts']);
    await v.unmount();
  }
  const v = await mount({});
  await press(v.input(), 'Enter');
  assert.deepEqual(world.log, [], 'an empty field is written only by the button');
  await type(v.input(), 'typed');
  await press(v.input(), 'Enter');
  assert.deepEqual(world.log, ['commit:typed']);
  await v.unmount();
  const pushing = await mount({ upstream: 'origin/feat' });
  await type(pushing.input(), 'typed');
  await press(pushing.input(), 'Enter');
  assert.deepEqual(world.log, ['commit:typed', 'push:feat']);
  await pushing.unmount();
});

test('on the default branch the commit goes on a new branch named from the message, unless that is unticked', async () => {
  const v = await mount({ branch: 'main', upstream: 'origin/main' });
  const box = () => v.host.querySelector('input[type=checkbox]:not(.cp-file-pick)') as HTMLInputElement;
  assert.equal(box().checked, true);
  assert.match(v.host.textContent ?? '', /On main: commit on a new branch/);
  await click(v.main());
  assert.deepEqual(world.log, ['write:commit:true', 'branch:add-the-finish-button', 'commit:Add the finish button']);
  world.log.length = 0;
  await click(box());
  await type(v.input(), 'straight to main');
  await click(v.main());
  assert.deepEqual(world.log, ['commit:straight to main']);
  await v.unmount();
  // the folder keeps that choice, also in a window opened later
  resetNewBranchChoices();
  const again = await mount({ branch: 'main', upstream: 'origin/main' }, { keep: true });
  const kept = again.host.querySelector('input[type=checkbox]:not(.cp-file-pick)') as HTMLInputElement;
  assert.equal(kept.checked, false);
  await again.unmount();
  // a folder with no remote commits in place unless the user ticks it
  const local = await mount({ branch: 'main', hasRemote: false });
  const tick = () => local.host.querySelector('input[type=checkbox]:not(.cp-file-pick)') as HTMLInputElement;
  assert.equal(tick().checked, false);
  await click(tick());
  assert.equal(tick().checked, true);
  await local.unmount();
  // off the default branch there is no such choice
  const feat = await mount({});
  assert.equal(feat.host.querySelector('input[type=checkbox]:not(.cp-file-pick)'), null);
  await feat.unmount();
  // a branch that cannot be made stops before the commit, with the reason on screen
  const failing = await mount({ branch: 'main', upstream: 'origin/main' });
  world.step = async () => ({ ok: false, text: 'Couldn’t create x: no' });
  await click(failing.main());
  assert.ok(!world.log.some((l) => l.startsWith('commit:')));
  assert.equal(failing.host.querySelector('[role=alert]')?.textContent, 'Couldn’t create x: no');
  assert.match(failing.host.querySelector('[aria-label=Progress]')?.textContent ?? '', /New branch/);
  await failing.unmount();
  // a branch step that throws says it could not make the branch
  const thrown = await mount({ branch: 'main', upstream: 'origin/main' });
  world.step = async () => Promise.reject(new Error('gone'));
  await click(thrown.main());
  assert.equal(thrown.host.querySelector('[role=alert]')?.textContent, 'Couldn’t create the branch.');
  await thrown.unmount();
});

test('a step shows while it runs and is gone once the run is done', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  const gate = deferred<any>();
  world.step = () => gate.promise;
  await type(v.input(), 'm');
  await click(v.main());
  const progress = () => [...v.host.querySelectorAll('[aria-label=Progress] li')].map((e) => e.textContent);
  assert.deepEqual(progress(), ['Commit', 'Push']);
  assert.equal(v.main().disabled, true);
  assert.equal(v.more()!.disabled, true);
  await act(async () => gate.resolve({ ok: true }));
  await flush();
  assert.deepEqual(progress(), []);
  assert.equal(v.main().disabled, false);
  await v.unmount();
});

test('a failed hook shows its output; Fix in chat sends it to this chat, and a send that fails keeps the card', async () => {
  const v = await mount({});
  world.commit = async () => ({ ok: false, stdout: '', stderr: 'eslint: 3 errors\nsrc/a.ts:1' });
  await type(v.input(), 'm');
  await click(v.main());
  assert.equal(v.host.querySelector('pre')?.textContent, 'eslint: 3 errors\nsrc/a.ts:1');
  assert.equal(v.input().value, 'm', 'the message is kept');
  world.send = false;
  await click(byText(v.host, 'Fix in chat'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'c1');
  assert.match(String(sent[0][1]), /^A git hook stopped the commit\.[\s\S]*eslint: 3 errors/);
  assert.deepEqual(sent[0][3], { human: true });
  assert.ok(v.host.querySelector('pre'), 'a message that was not sent leaves the card');
  world.send = true;
  await click(byText(v.host, 'Fix in chat'));
  assert.equal(v.host.querySelector('pre'), null);
  // Dismiss
  await click(v.main());
  await click(byText(v.host, 'Dismiss'));
  assert.equal(v.host.querySelector('pre'), null);
  // a cause git names is a toast, not a hook card
  world.commit = async () => ({ ok: false, stdout: '', stderr: 'fatal: Unable to create index.lock' });
  await click(v.main());
  assert.equal(v.host.querySelector('pre'), null);
  assert.deepEqual(toasts.at(-1), ['Another git command is using this repository. Try again when it finishes.', 'error']);
  await v.unmount();
});

test('a rejected push offers Pull, which pulls; the commit stands', async () => {
  const v = await mount({ upstream: 'origin/feat' });
  world.step = async (step) =>
    step === 'push' ? { ok: false, rejected: true, text: 'The remote has commits this branch lacks. Pull first.' } : { ok: true };
  await type(v.input(), 'm');
  await click(v.main());
  assert.deepEqual(world.log, ['commit:m', 'push:feat']);
  assert.match(v.host.querySelector('[role=alert]')?.textContent ?? '', /Push rejected/);
  await click(byText(v.host, 'Pull'));
  assert.equal(world.log.at(-1), 'pull:feat');
  assert.equal(v.host.querySelector('[role=alert]'), null);
  assert.deepEqual(toasts.at(-1), ['Pulled', 'success']);
  // a pull that would conflict changes nothing, names the files and asks the chat to merge
  for (const [conflicts, title] of [
    [['src/a.ts'], 'Can’t pull: 1 file conflicts. Nothing changed.'],
    [['src/a.ts', 'b.md'], 'Can’t pull: 2 files conflict. Nothing changed.'],
  ] as const) {
    world.step = async (step) =>
      step === 'push' ? { ok: false, rejected: true, text: 'Pull first.' } : { ok: false, text: 'conflict', conflicts };
    await click(v.main());
    await click(byText(v.host, 'Pull'));
    assert.equal(v.host.querySelector('[role=alert] strong')?.textContent, title);
    assert.equal(v.host.querySelector('[role=alert] pre')?.textContent, conflicts.join('\n'));
  }
  await click(byText(v.host, 'Fix in chat'));
  assert.match(String(sent.at(-1)![1]), /^origin\/feat has commits that conflict[\s\S]*src\/a\.ts\nb\.md/);
  // a pre-push hook that stopped it shows its output, with the way to fix it
  world.step = async () => ({ ok: false, text: 'A git hook stopped the push.', hook: '2 tests failed' });
  await click(v.main());
  assert.match(v.host.querySelector('[role=alert]')?.textContent ?? '', /^A git hook stopped the push2 tests failed/);
  await click(byText(v.host, 'Fix in chat'));
  assert.match(String(sent.at(-1)![1]), /^A git hook stopped the push\.[\s\S]*2 tests failed/);
  // a push that fails for another reason says why; a step that throws says it could not
  world.step = async () => ({ ok: false, text: 'Couldn’t push feat: denied' });
  await click(v.main());
  assert.equal(v.host.querySelector('[role=alert]')?.textContent, 'Couldn’t push feat: denied');
  await v.unmount();
  const thrown = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [file('a')] });
  await click(thrown.host.querySelector('.cp-file-pick'));
  world.step = async () => Promise.reject(new Error('gone'));
  await click(thrown.main());
  assert.equal(thrown.host.querySelector('[role=alert]')?.textContent, 'Couldn’t push.');
  await thrown.unmount();
});

test('a pull that would conflict after the remote branch lost its name still says whose commits they are', async () => {
  const v = await mount({ upstream: 'origin/feat', behind: 1 }, { files: [] });
  world.repo = repo({ upstream: null });
  world.step = async () => ({ ok: false, text: 'conflict', conflicts: ['src/a.ts'] });
  await click(v.main());
  await click(byText(v.host, 'Fix in chat'));
  assert.match(String(sent.at(-1)![1]), /^The remote branch has commits that conflict/);
  await v.unmount();
});

test('Push, Pull and View PR run from the button and its menu', async () => {
  const v = await mount({ upstream: 'origin/feat', ahead: 1 }, { files: [file('a')] });
  await click(v.host.querySelector('.cp-file-pick'));
  await click(v.main());
  assert.deepEqual(world.log, ['push:feat']);
  assert.deepEqual(toasts.at(-1), ['Pushed', 'success']);
  await v.unmount();
  const open = await mount({ upstream: 'origin/feat' }, { pr: PR, files: [file('a')] });
  await click(open.host.querySelector('.cp-file-pick'));
  await click(open.main());
  assert.deepEqual(world.opened, [PR.url]);
  world.openFails = true;
  await click(open.main());
  assert.deepEqual(toasts.at(-1), ['Couldn’t open the link', 'error']);
  await open.unmount();
  // a menu entry runs too, and View PR is reachable from it
  const menu = await mount({ upstream: 'origin/feat', behind: 1 }, { pr: PR, files: [file('a')] });
  await click(menu.host.querySelector('.cp-file-pick'));
  assert.equal(menu.label(), 'Pull');
  assert.deepEqual(await menu.menu(), ['View PR']);
  await click(maybeText(menu.host, 'View PR', '[role=menuitem]'));
  assert.deepEqual(world.opened, [PR.url]);
  await menu.unmount();
});

test('Create PR opens the form with its words written for the user', async () => {
  const v = await mount({ upstream: 'origin/feat' }, { files: [file('a')] });
  await click(v.host.querySelector('.cp-file-pick'));
  world.draft = { status: 'draft', branch: 'feat', base: 'main', stacked: false, title: 'From commits', body: 'old body', commits: 1 };
  world.write = async () => ({ title: 'Written title', body: 'Written body' });
  await click(v.main());
  await flush();
  const title = v.host.querySelector('[aria-label="Pull request title"]') as HTMLInputElement;
  assert.equal(title.value, 'Written title');
  assert.equal((v.host.querySelector('[aria-label="Pull request description"]') as HTMLTextAreaElement).value, 'Written body');
  assert.deepEqual(world.log, ['write:pr']);
  await click(byText(v.host, 'Cancel'));
  assert.equal(v.host.querySelector('form'), null);
  await v.unmount();
});

test('a double click, or Enter on top of a click, commits once', async () => {
  const v = await mount({});
  const gate = deferred<any>();
  world.write = () => gate.promise;
  await act(async () => {
    v.main().click();
    v.main().click();
  });
  await press(v.input(), 'Enter');
  await act(async () => gate.resolve('Written once'));
  await flush();
  assert.deepEqual(world.log, ['write:commit:true', 'commit:Written once']);
  await v.unmount();
});

test('a file unticked while the message is written stays out of the commit', async () => {
  const files = [file('a'), file('b')];
  const v = await mount({}, { files });
  const gate = deferred<any>();
  world.write = () => gate.promise;
  const seen: unknown[] = [];
  world.commit = async (_m, f) => (seen.push(f), { ok: true, stdout: '', stderr: '' });
  await act(async () => v.main().click());
  await click(v.host.querySelectorAll('.cp-file-pick')[1]);
  await act(async () => gate.resolve('Both files'));
  await flush();
  assert.deepEqual(seen, [[{ path: 'a', oldPath: undefined, isCopy: undefined, isDeleted: undefined }]]);
  await v.unmount();
});

test('a conflict holds the commit', async () => {
  const blocked = await render(
    createElement(function Held() {
      const draft = useCommitDraft('/repo');
      return createElement(CommitBox, {
        commit: async () => ({ ok: true, stdout: '', stderr: '' }),
        files: [file('a'), file('c')],
        draft,
        conflicted: ['c'],
        live: () => true,
        done: () => {},
        finish: { chatId: 'c1', cwd: '/repo' },
      });
    }),
  );
  await flush();
  const b = blocked.host.querySelector('.cp-commit button') as HTMLButtonElement;
  assert.equal(b.disabled, true);
  assert.equal(b.title, 'Resolve conflicts in 1 file first');
  await type(blocked.host.querySelector('.cp-commit input'), 'm');
  await press(blocked.host.querySelector('.cp-commit input'), 'Enter');
  assert.deepEqual(toasts.at(-1), ['Resolve conflicts in 1 file first.', 'error']);
  await blocked.unmount();
  // every changed file is in conflict and the remote is ahead: the commit is still what waits, not a pull
  world.repo = repo({ upstream: 'origin/feat', behind: 1 });
  const all = await render(
    createElement(function AllHeld() {
      const draft = useCommitDraft('/repo');
      return createElement(CommitBox, {
        commit: async () => ({ ok: true, stdout: '', stderr: '' }),
        files: [file('c')],
        draft,
        conflicted: ['c'],
        live: () => true,
        done: () => {},
        finish: { chatId: 'c1', cwd: '/repo' },
      });
    }),
  );
  await flush();
  const held = all.host.querySelector('.cp-commit button') as HTMLButtonElement;
  assert.deepEqual([held.textContent?.trim(), held.disabled], ['Commit', true]);
  await all.unmount();
});
