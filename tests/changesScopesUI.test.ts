// The Changes pane's commits, comparisons and its two hiding toggles (DiffPanel.tsx, ChangesScopePicker.tsx), over a real small repository where the pane reads git.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  store,
  git,
  native,
  act,
  mount,
  label,
  menuItem,
  one,
  settle,
  sections,
  calls,
  confirms,
  setConfirmAnswer,
  mode,
} from './support/diff-panel-ui/fixture.ts';
import { git as sh, historyRepo, runnerOf } from './support/history-repo.ts';
import { typeInto } from './support/shell-panels-kit.ts';
import { localChangesSource, COMMIT_MISSING } from '../src/lib/changesSource.ts';
import { resetViewedMarks } from '../src/lib/diffViewed.ts';

const { DiffPanel } = await import('../src/components/panels/DiffPanel.tsx');

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'changes-scopes-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const repo = path.join(base, 'repo');
const ids = historyRepo(repo);
const realRun = runnerOf(repo);
beforeEach(() => {
  localStorage.clear();
  resetViewedMarks();
  setConfirmAnswer(true);
});
const useRepo = () => {
  git.run = (args: string[]) => realRun(args);
  git.diff = async () => '';
};
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await settle(act, 20);
};
const scopeName = (host: HTMLElement) => one(host, '.cp-scope span').textContent;
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.changes-picker [role="option"]')];
const pick = async (host: HTMLElement, item: string) => {
  await click(one(host, '.cp-scope'));
  await click(menuItem(host, item));
};
const option = (host: HTMLElement, text: string) => one(host, '.changes-picker [role="option"]', text);
const input = (host: HTMLElement) => one(host, '.changes-picker input') as HTMLInputElement;
const key = async (el: HTMLElement, k: string) => {
  await act(async () => void el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true })));
  await settle(act, 20);
};

test('a commit is picked from the branch’s list: its message and first-parent change show, and nothing acts on it', async () => {
  useRepo();
  const r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Commits');
  assert.ok(rows(r.host).length >= 4, 'three own commits and the row for older ones');
  await click(option(r.host, 'Show older commits'));
  assert.ok(r.host.textContent!.includes('Older commits'));
  assert.ok(option(r.host, 'first commit'));
  await click(option(r.host, 'merge side'));
  assert.equal(scopeName(r.host), `Commit ${ids.merge.slice(0, 7)}`);
  assert.ok(one(r.host, '.cp-commit-message').textContent!.includes('Merge commit: changes against its first parent'));
  assert.deepEqual(sections(r.host), ['side.txt']);
  assert.equal(r.host.querySelector('[data-comment]'), null);
  assert.equal(r.host.textContent!.includes('Discard all changes'), false);
  assert.equal(store.get().prefs.changesScopeByProject, undefined, 'a commit is not kept');
  // the picker marks what is shown, and a body shows under the subject
  await pick(r.host, 'Commits');
  assert.ok(option(r.host, 'merge side').querySelector('.menu-check svg'));
  await click(option(r.host, 'add a line'));
  assert.equal(one(r.host, '.cp-commit-message pre').textContent, 'with a body');
  await click(label(r.host, 'Refresh'));
  assert.deepEqual(sections(r.host), ['a.txt']);
  await r.unmount();
});

test('the commit field finds by subject as it is typed, arrows and Enter pick, and a failed read is said', async () => {
  useRepo();
  const r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Commits');
  await act(async () => typeInto(input(r.host), 'second'));
  await settle(act, 300);
  assert.deepEqual(rows(r.host).length, 1);
  await key(input(r.host), 'Enter');
  assert.equal(scopeName(r.host), `Commit ${ids.second.slice(0, 7)}`);
  await pick(r.host, 'Commits');
  await act(async () => typeInto(input(r.host), 'nothing like it'));
  await settle(act, 300);
  assert.ok(r.host.textContent!.includes('No commits'));
  git.run = (args: string[]) => (args[0] === 'log' ? { ok: false, stdout: '', stderr: 'fatal: unreadable' } : realRun(args));
  await act(async () => typeInto(input(r.host), 'again'));
  await settle(act, 300);
  assert.equal(one(r.host, '.changes-picker [role="alert"]').textContent, 'fatal: unreadable');
  await r.unmount();
  // the older page is reached with the keyboard too
  useRepo();
  const again = await mount({}, 't1', {}, {}, repo);
  await pick(again.host, 'Commits');
  const before = rows(again.host).length;
  for (let i = 1; i < before; i++) await key(input(again.host), 'ArrowDown');
  await key(input(again.host), 'Enter');
  assert.ok(rows(again.host).length > before - 1);
  assert.ok(option(again.host, 'first commit'));
  await again.unmount();
});

test('comparing with a branch is kept for the project, and a branch that disappears falls back with one line', async () => {
  useRepo();
  sh(repo, 'branch', 'doomed', ids.second);
  let r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Compare with…');
  await act(async () => typeInto(input(r.host), 'doom'));
  await settle(act, 20);
  assert.equal(rows(r.host).length, 1);
  await click(option(r.host, 'doomed'));
  assert.equal(scopeName(r.host), 'vs doomed');
  assert.ok(sections(r.host).includes('side.txt'));
  assert.equal(store.get().diffPanel.scope, undefined);
  const prefs = store.get().prefs;
  assert.deepEqual(prefs.changesScopeByProject, { [repo]: 'compare:refs/heads/doomed' });
  assert.equal(prefs.changesScope, undefined);
  await r.unmount();
  r = await mount({}, 't1', {}, prefs, repo);
  assert.equal(scopeName(r.host), 'vs doomed', 'reopened on the kept scope');
  // another project does not take it
  const other = await mount({}, 't1', {}, prefs, '/elsewhere');
  assert.equal(scopeName(other.host), 'Branch');
  await other.unmount();
  sh(repo, 'branch', '-qD', 'doomed');
  await click(label(r.host, 'Refresh'));
  assert.equal(scopeName(r.host), 'Branch');
  assert.equal(one(r.host, '[role="status"].cp-hidden-tests').textContent, 'doomed is gone. Showing Branch changes.');
  await pick(r.host, 'Uncommitted changes');
  assert.equal(r.host.querySelector('[role="status"].cp-hidden-tests'), null);
  await r.unmount();
});

test('a remote branch says so, no branches says so, and an unrelated one shows why nothing is compared', async () => {
  useRepo();
  sh(repo, 'update-ref', 'refs/remotes/origin/far', ids.first);
  const r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Compare with…');
  assert.ok(option(r.host, 'origin/far').textContent!.includes('Remote'));
  await act(async () => typeInto(input(r.host), 'zzz'));
  assert.ok(r.host.textContent!.includes('No branches'));
  await r.unmount();
  git.run = (args: string[]) =>
    args[0] === 'merge-base' && args[1] === 'HEAD' && args[2].startsWith('refs/') ? { ok: false, stdout: '', stderr: '' } : realRun(args);
  const source = localChangesSource(repo);
  assert.deepEqual(await source.read('compare:refs/heads/main', false, () => true), {
    kind: 'notice',
    text: 'These branches share no history.',
  });
  assert.deepEqual(await source.read(`commit:${'f'.repeat(40)}`, false, () => true), { kind: 'notice', text: COMMIT_MISSING });
  assert.ok((await source.history.refs()).length);
  git.run = (args: string[]) => (args[0] === 'diff' ? { ok: false, stdout: '', stderr: '' } : realRun(args));
  await assert.rejects(
    source.read(`commit:${ids.own}`, false, () => true),
    /Could not read that commit/,
  );
  const info = native.git.info;
  native.git.info = async () => null;
  await assert.rejects(source.history.commits({ skip: 0, query: '' }), /not a git repository/);
  native.git.info = info;
  sh(repo, 'update-ref', '-d', 'refs/remotes/origin/far');
});

const change = (file: string, from: string, to: string) =>
  [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, '@@ -1,2 +1,2 @@', ' keep', `-${from}`, `+${to}`].join('\n');
const MIXED = [change('src/a.ts', 'old', 'new'), change('src/a.test.ts', 'was', 'is'), change('src/space.ts', 'a  =  1', 'a = 1')].join(
  '\n',
);
const fakeRepo = () => {
  git.run = (args: string[]) => ({ ok: true, stdout: args[0] === 'rev-parse' ? '/repo\n' : '', stderr: '' });
  git.diff = async () => MIXED;
};
const option2 = async (host: HTMLElement, text: string) => {
  await click(label(host, 'Changes options'));
  await click(menuItem(host, text));
};

test('hidden test files are counted in one line and left out of the counts, the commit and Discard all', async () => {
  fakeRepo();
  const r = await mount({ scope: 'uncommitted' });
  assert.equal(one(r.host, '.cp-scope .diff-stat').textContent, '+3 -3');
  await option2(r.host, 'Hide test files');
  assert.equal(store.get().prefs.changesHideTests, true);
  assert.deepEqual(sections(r.host), ['src/a.ts', 'src/space.ts']);
  assert.ok(one(r.host, '.cp-hidden-tests').textContent!.startsWith('1 test file hidden'));
  assert.equal(one(r.host, '.cp-scope .diff-stat').textContent, '+2 -2');
  await click(label(r.host, 'Changes options'));
  assert.equal(r.host.textContent!.includes('Discard all changes'), false);
  await click(label(r.host, 'Changes options'));
  await act(async () => typeInto(one(r.host, '.cp-commit input') as HTMLInputElement, 'msg'));
  assert.ok(one(r.host, '.cp-commit button').textContent!.includes('Commit 2 of 3'));
  calls.length = 0;
  await click(one(r.host, '.cp-commit button'));
  const added = calls.find((c) => c[0] === 'git' && c[1] === 'add')!;
  assert.ok(added.join(' ').includes('src/a.ts'));
  assert.equal(added.join(' ').includes('a.test.ts'), false);
  await click(one(r.host, '.cp-hidden-tests button'));
  assert.equal(sections(r.host).length, 3);
  assert.equal(r.host.querySelector('.cp-hidden-tests'), null);
  await r.unmount();
  git.diff = async () => [change('src/a.test.ts', 'was', 'is'), change('b_test.go', 'x', 'y')].join('\n');
  const two = await mount({ scope: 'uncommitted' }, 't1', {}, { changesHideTests: true });
  assert.ok(one(two.host, '.cp-hidden-tests').textContent!.startsWith('2 test files hidden'));
  await two.unmount();
  // a file asked for by name is shown though it is a test
  fakeRepo();
  const asked = await mount({ scope: 'uncommitted', file: 'src/a.test.ts' }, 't1', {}, { changesHideTests: true });
  await settle(act, 100);
  assert.equal(sections(asked.host).length, 3);
  await asked.unmount();
});

test('with whitespace hidden a file with hidden edits takes no line comment, and a discard says they go too', async () => {
  fakeRepo();
  const r = await mount({ scope: 'uncommitted' });
  const commentable = () => [...r.host.querySelectorAll('[data-comment]')].map((b) => b.getAttribute('data-comment'));
  assert.equal(commentable().length, 3);
  await option2(r.host, 'Hide whitespace changes');
  assert.deepEqual(commentable(), ['src/a.ts', 'src/a.test.ts']);
  assert.equal(one(r.host, '.cp-scope .diff-stat').textContent, '+2 -2');
  // the list of files counts as the diff under it does
  const listed = () => [...r.host.querySelectorAll('.cp-file-row')].map((row) => row.textContent!.replace(/\s+/g, ' ').trim());
  assert.ok(
    listed().some((row) => row.endsWith('space.ts')),
    listed().join(' | '),
  );
  setConfirmAnswer(false);
  confirms.length = 0;
  await option2(r.host, 'Discard all changes');
  assert.ok(String(confirms[0]).includes('Hidden whitespace changes are discarded too.'));
  await r.unmount();
});

test('a review finding in a hidden test file shows it', async () => {
  fakeRepo();
  store.set({ reviewMarks: {} });
  const findings = [{ file: 'src/a.test.ts', line: 2, summary: 'wrong' }];
  const turns = [{ id: 't', status: 'completed', items: [{ id: 'r1', type: 'exitedReviewMode', review: '', level: 'high', findings }] }];
  const walk = { scope: 'uncommitted', walk: { chatId: 't1', reviewId: 'r1', current: 0, settled: true } };
  const r = await mount(walk, 't1', { t1: { turns } }, { changesHideTests: true });
  await settle(act, 100);
  assert.equal(sections(r.host).length, 3);
  assert.ok(r.host.querySelector('[data-finding]'));
  await r.unmount();
});

test('whitespace hidden from the start, in the split view, and a commit without a message', async () => {
  fakeRepo();
  const r = await mount({ scope: 'uncommitted' }, 't1', {}, { changesWhitespace: false });
  await click(mode(r.host, 'Split'));
  assert.equal(r.host.querySelectorAll('.cp-file').length, 3);
  await r.unmount();
  useRepo();
  sh(repo, 'commit', '-q', '--allow-empty', '--allow-empty-message', '-m', '');
  const blank = await mount({}, 't1', {}, {}, repo);
  await pick(blank.host, 'Commits');
  assert.ok(option(blank.host, '(no message)'));
  await blank.unmount();
  sh(repo, 'reset', '-q', '--soft', ids.merge);
});

test('a chat’s project keeps the scope, and a pick made in one project is not asked of another', async () => {
  useRepo();
  const project = { id: 'p1', codexId: null, name: 'p', roots: [{ path: repo }], source: 'local' };
  store.set({ threads: { t1: { id: 't1', cwd: repo } }, savedProjects: [project], chatProject: {}, home: '/home/u' });
  const r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Uncommitted changes');
  assert.deepEqual(store.get().prefs.changesScopeByProject, { p1: 'uncommitted' });
  await r.unmount();
  const request = store.get().diffPanel;
  const prefs = store.get().prefs;
  store.set({ threads: {}, savedProjects: [] });
  const other = await mount(request, 't1', {}, { changesScopeByProject: prefs.changesScopeByProject }, '/elsewhere');
  assert.equal(scopeName(other.host), 'Branch');
  await other.unmount();
});

test('a commit a caller asks for opens, and is not asked of another project', async () => {
  useRepo();
  const project = { id: 'p1', codexId: null, name: 'p', roots: [{ path: repo }], source: 'local' };
  store.set({ threads: { t1: { id: 't1', cwd: repo } }, savedProjects: [project], chatProject: {}, home: '/home/u' });
  const r = await mount({ scope: `commit:${ids.second}` }, 't1', {}, {}, repo);
  assert.equal(scopeName(r.host), `Commit ${ids.second.slice(0, 7)}`);
  const request = store.get().diffPanel;
  await r.unmount();
  // the same request read again in the same project still shows it
  const again = await mount(request, 't1', {}, {}, repo);
  assert.equal(scopeName(again.host), `Commit ${ids.second.slice(0, 7)}`);
  const asked = store.get().diffPanel;
  await act(async () => store.set({ threads: {}, savedProjects: [] }));
  await settle(act, 20);
  assert.equal(store.get().diffPanel, asked);
  assert.equal(scopeName(again.host), 'Branch');
  await again.unmount();
});

test('a turn’s whole paths are judged inside the folder: the folders above the project are not its tests', async () => {
  const cwd = '/code/test/ShopTests/shop';
  const edit = (name: string) => ({ path: `${cwd}/${name}`, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' });
  const item = { id: 'f1', type: 'fileChange', status: 'completed', changes: [edit('src/cart.ts'), edit('src/cart.test.ts')] };
  const turns = [{ id: 't', status: 'completed', items: [item] }];
  const runtime = { t1: { turns } };
  const r = await mount({ scope: 'turn' }, 't1', runtime, { changesHideTests: true }, cwd);
  assert.deepEqual(sections(r.host), [`${cwd}/src/cart.ts`]);
  assert.equal(one(r.host, '.cp-scope .diff-stat').textContent, '+1 -1');
  assert.ok(one(r.host, '.cp-hidden-tests').textContent!.startsWith('1 test file hidden'));
  await r.unmount();
});

test('while a commit search waits, the rows of the search before are neither shown nor picked', async () => {
  useRepo();
  const r = await mount({}, 't1', {}, {}, repo);
  await pick(r.host, 'Commits');
  assert.ok(rows(r.host).length);
  await act(async () => typeInto(input(r.host), ids.second));
  assert.equal(rows(r.host).length, 0);
  assert.ok(r.host.textContent!.includes('Loading'));
  await key(input(r.host), 'Enter');
  assert.equal(scopeName(r.host), 'Branch', 'nothing was picked');
  assert.ok(input(r.host), 'the picker stays open');
  await settle(act, 300);
  await key(input(r.host), 'Enter');
  assert.equal(scopeName(r.host), `Commit ${ids.second.slice(0, 7)}`);
  await r.unmount();
});

test('the line about a gone branch stays in its chat, and goes when a caller asks for another scope', async () => {
  useRepo();
  const line = (host: HTMLElement) => host.querySelector('[role="status"].cp-hidden-tests');
  const gone = async () => {
    const r = await mount({}, 't1', {}, { changesScopeByProject: { [repo]: 'compare:refs/heads/never' } }, repo);
    await settle(act, 50);
    assert.ok(line(r.host));
    return r;
  };
  const chat = await gone();
  await chat.rerender(h(DiffPanel, { cwd: repo, threadId: 't2' }));
  await settle(act, 20);
  assert.equal(line(chat.host), null);
  await chat.unmount();
  const asked = await gone();
  await act(async () => store.set({ diffPanel: { scope: 'uncommitted' } }));
  await settle(act, 20);
  assert.equal(line(asked.host), null);
  await asked.unmount();
});

test('a discard speaks of hidden whitespace only for the files it takes', async () => {
  fakeRepo();
  const r = await mount({ scope: 'uncommitted' }, 't1', {}, { changesWhitespace: false });
  setConfirmAnswer(false);
  const asked = async (file: string) => {
    confirms.length = 0;
    await click(one(one(r.host, `.cp-file[data-path="${file}"]`), '[aria-label="File actions"]'));
    await click(menuItem(r.host, 'Discard changes'));
    return String(confirms[0]);
  };
  assert.equal((await asked('src/a.ts')).includes('whitespace'), false);
  assert.ok((await asked('src/space.ts')).includes('Hidden whitespace changes are discarded too.'));
  await r.unmount();
});
