// The Changes pane's source for a chat on a machine, asked for commits, branches and one commit's or comparison's patch (src/lib/machineChangesSource.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';
import { COMMIT_MISSING, NO_SHARED_HISTORY } from '../src/lib/changesSource.ts';
import { machineCapabilities, machineChangesSource } from '../src/lib/machineChangesSource.ts';

let reply: any;
const asked: any[] = [];
installNativeStub({ host: { gitHistory: async (id: string, q: unknown) => (asked.push([id, q]), reply) } });
const source = machineChangesSource({ id: 'ssh:me@box', name: 'box' }, '/srv/app');
const PATCH = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n';
const info = { sha: 'a'.repeat(40), short: 'aaaaaaa', subject: 's', body: '', author: 't', at: 1, merge: false };

test('the wire types of the history load', async () => {
  // declarations only: loading them keeps a runtime line from slipping in unseen
  assert.ok(await import('../src/lib/hostHistory.ts'));
  assert.ok(await import('../src/lib/native/host.ts'));
});

test('the pickers list what the Host lists, and say its refusal', async () => {
  reply = { value: { isRepo: true, commits: [info], more: true } };
  assert.deepEqual(await source.history.commits({ skip: 0, query: 'q' }), { commits: [info], more: true });
  assert.deepEqual(asked.at(-1), ['ssh:me@box', { path: '/srv/app', op: 'commits', skip: 0, query: 'q' }]);
  reply = { value: { isRepo: true, refs: [{ ref: 'refs/heads/a', name: 'a', remote: false }] } };
  assert.equal((await source.history.refs()).length, 1);
  reply = { value: { isRepo: false } };
  assert.deepEqual(await source.history.commits({ skip: 0, query: '' }), { commits: [], more: false });
  assert.deepEqual(await source.history.refs(), []);
  reply = { error: { code: 'host_outdated', message: 'Update the Host on that machine to see its commits and branches.' } };
  await assert.rejects(source.history.refs(), /Update the Host/);
});

test('a commit and a comparison read their patch; a gone branch, a missing commit and unrelated histories are said', async () => {
  const read = async (scope: any, value: any) => ((reply = { value }), source.read(scope, false, () => true));
  const shown: any = await read(`commit:${info.sha}`, { isRepo: true, patch: PATCH, info });
  assert.equal(shown.commit, info);
  assert.equal(shown.files.length, 1);
  assert.deepEqual(asked.at(-1)[1], { path: '/srv/app', op: 'commit', sha: info.sha });
  const compared: any = await read('compare:refs/heads/a:b', { isRepo: true, patch: PATCH, truncated: true });
  assert.deepEqual(asked.at(-1)[1], { path: '/srv/app', op: 'compare', ref: 'refs/heads/a:b' });
  assert.ok(compared.cut);
  assert.deepEqual(await read('compare:refs/heads/a', { isRepo: true, gone: true }), { kind: 'gone' });
  assert.deepEqual(await read(`commit:${info.sha}`, { isRepo: true, missing: true }), { kind: 'notice', text: COMMIT_MISSING });
  assert.deepEqual(await read('compare:refs/heads/a', { isRepo: true, patch: '', unreadable: true }), {
    kind: 'notice',
    text: NO_SHARED_HISTORY,
  });
});

test('a Host older than this app offers no commits or branches, and says why', () => {
  assert.deepEqual(machineCapabilities('box', true).history, {
    on: false,
    reason: 'Update the Host on that machine to see its commits and branches',
  });
});
