// The branch's recent commits (src/components/panels/CommitHistory.tsx): a graph per row, refs and subject, id to copy, and git's refusals in words.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { act, createElement as h } from 'react';
import './support/dom.ts';
import { tick } from './support/async-scenarios.ts';
import { fakeStore, render } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';
import { installNative } from '../src/lib/native.ts';
import { fakeNative } from './support/ports/native.ts';

const store = fakeStore({});
stubStore(store.exports);
const copied: unknown[][] = [];
const { mockSource } = await import('./support/stubs.ts');
mockSource('src/session/clipboard.ts', { copyText: (...a: unknown[]) => copied.push(a) });
const { CommitHistory, HISTORY_LIMIT } = await import('../src/components/panels/CommitHistory.tsx');

const sha = (c: string) => c.repeat(40);
const rec = (s: string, parents: string, refs = '', subject = 'msg') => `${s}\0${parents}\0Ada\x001700000000\0${refs}\0${subject}\0\n`;
let answer: () => Promise<{ ok: boolean; code: number; stdout: string; stderr: string }>;
const asked: string[][] = [];

beforeEach(() => {
  copied.length = 0;
  asked.length = 0;
  installNative(
    fakeNative({
      git: {
        run: (_cwd: string, args: string[]) => {
          asked.push(args);
          return answer();
        },
      },
    }),
  );
});
const settle = async () => {
  await tick();
  await act(async () => {});
};

test('commits show with their graph, refs, id, author and age; a click copies the id', async () => {
  answer = async () => ({
    ok: true,
    code: 0,
    stdout: [
      rec(sha('e'), `${sha('b')} ${sha('f')}`, 'HEAD -> main, origin/main', 'Merge feature'),
      rec(sha('f'), sha('a'), '', 'Feature'),
      rec(sha('b'), sha('a'), '', 'Fix'),
      rec(sha('a'), '', 'tag: v1', 'Initial'),
    ].join(''),
    stderr: '',
  });
  const now = 1_700_000_000_000 + 2 * 86_400_000;
  const r = await render(h(CommitHistory, { cwd: '/repo', version: 1, now }));
  await settle();
  assert.equal(asked[0][1], `--max-count=${HISTORY_LIMIT}`);
  const rows = [...r.host.querySelectorAll('.commit-row')];
  assert.equal(rows.length, 4);
  assert.deepEqual(
    [...rows[0].querySelectorAll('.commit-ref')].map((e) => e.textContent),
    ['main', 'origin/main'],
  );
  assert.equal(rows[0].querySelector('.commit-subject')!.textContent, 'Merge feature');
  assert.equal(rows[0].querySelector('.commit-meta')!.textContent, 'eeeeeee · Ada · 2d');
  assert.ok(rows[0].querySelector('circle.merge'), 'a merge has its own dot');
  assert.equal(rows[0].querySelectorAll('svg path').length, 2, 'a merge leads to both parents');
  assert.equal(rows[0].querySelectorAll('svg line').length, 0, 'the tip has no line coming in');
  assert.ok(rows[1].querySelectorAll('svg line').length >= 1, 'a commit a newer one leads to has a line in');
  assert.equal(rows[3].querySelectorAll('svg path').length, 1, 'the root leads nowhere, and the feature lane joins it');
  await act(() => (rows[1].querySelector('.commit-main') as HTMLElement).click());
  assert.deepEqual(copied, [[sha('f'), 'Commit id copied']]);
  await r.unmount();
});

test('an empty repository, a log git refuses and a failed call each say so', async () => {
  answer = async () => ({ ok: false, code: 128, stdout: '', stderr: "fatal: your current branch 'main' does not have any commits yet" });
  const empty = await render(h(CommitHistory, { cwd: '/repo', version: 1 }));
  await settle();
  assert.equal(empty.host.textContent, 'No commits yet');
  await empty.unmount();
  answer = async () => ({ ok: false, code: 128, stdout: '', stderr: 'fatal: bad object' });
  const refused = await render(h(CommitHistory, { cwd: '/repo', version: 1 }));
  await settle();
  assert.equal(refused.host.textContent, 'Could not read the history');
  await refused.unmount();
  answer = async () => {
    throw new Error('spawn failed');
  };
  const failed = await render(h(CommitHistory, { cwd: '/repo', version: 1 }));
  await settle();
  assert.equal(failed.host.textContent, 'Could not read the history');
  await failed.unmount();
});

test('an answer for a folder the view has left is not shown', async () => {
  let release!: (v: any) => void;
  answer = () => new Promise((r) => (release = r));
  const r = await render(h(CommitHistory, { cwd: '/repo', version: 1 }));
  await r.unmount();
  release({ ok: true, code: 0, stdout: rec(sha('a'), ''), stderr: '' });
  await settle();
  assert.equal(r.host.querySelector('.commit-row'), null);
});
