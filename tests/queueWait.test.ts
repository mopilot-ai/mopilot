// The queue tray's reason for each waiting message, including one kept across a restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitLabel } from '../src/lib/queueWait.ts';

const q = (waitingFor: string, extra: any = {}) => ({ id: 'q', text: '', attachments: [], opts: {}, waitingFor, ...extra }) as any;

test('each wait reason reads as the tray shows it', () => {
  assert.equal(waitLabel(q('compaction')), 'Will send after compaction');
  assert.equal(waitLabel(q('voiceConversation')), 'Waiting for voice conversation to close');
  assert.equal(waitLabel(q('audioRecovery')), 'Recovered audio · Review before sending');
  assert.equal(waitLabel(q('restartRecovery')), 'Queued before the restart · Review before sending');
  assert.equal(waitLabel(q('host')), 'Waiting for host');
  assert.equal(waitLabel(q('hostMoving')), 'Waiting for the switch');
  assert.equal(waitLabel(q('hostMoving', { movingTo: 'Studio' })), 'Waiting for the switch to Studio');
  assert.equal(waitLabel(q('hostMoved')), 'Chat moved to another machine');
  assert.equal(waitLabel(q('orgSignin')), 'Organization sign-in needed');
  assert.equal(waitLabel(q('compactionRetry')), 'Retry when ready');
});

test("a Host's refusal shows its own words when it named the reason, else a generic line", () => {
  assert.equal(waitLabel(q('hostRefused')), 'Host did not accept it');
  assert.equal(waitLabel(q('hostRefused', { error: 'busy' })), 'Host did not accept it: busy');
  assert.equal(waitLabel(q('hostRefused', { error: 'Signed out', refusal: { own: true } })), 'Signed out');
  assert.equal(waitLabel(q('hostRefused', { error: 'Org', refusal: { named: true } })), 'Org');
  assert.equal(waitLabel(q('hostRefused', { refusal: { own: true } })), 'Host did not accept it');
});
