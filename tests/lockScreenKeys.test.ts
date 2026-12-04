// Lock Screen triage (#6151): the per-phone key of a Mac's card pushes: handed over, acked, rotated and kept sealed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { CARD_KEY_ROTATE_MS } from '../shared/remote/pushSettings.mjs';
import { fakeSafe, fs, tempDir } from './support/remoteKit.ts';
import { tick } from './support/async-scenarios.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { PushCardKeys, RESEND_MS } = require('../electron/remote/pushCardKeys.cjs');
const { recentIgnored } = require('../electron/ignored.cjs');

/* -- the card key --------------------------------------------------- */

function keyRig(o: { flag?: boolean; pairs?: string[]; file?: string } = {}) {
  const sent: any[] = [];
  const state = {
    flag: o.flag ?? true,
    pairs: o.pairs ?? ['p1'],
    now: 1_000_000,
    fail: false,
  };
  let devicesChanged = () => {};
  let heard = (_pair: string) => {};
  const safe = fakeSafe();
  const file = o.file ?? join(tempDir(), 'push-cards.key');
  const make = () =>
    new PushCardKeys({
      file,
      safe,
      fs,
      channel: {
        send: (pair: string, msg: any) => (state.fail ? Promise.reject(new Error('offline')) : (sent.push([pair, msg]), Promise.resolve())),
        onMessage: (fn: any) => ((heard = fn), () => {}),
      },
      devices: {
        list: () => state.pairs.map((pairId) => ({ pairId })),
        onChange: (fn: any) => ((devicesChanged = fn), () => {}),
      },
      enabled: () => state.flag,
      now: () => state.now,
    });
  return {
    keys: make(),
    make,
    sent,
    state,
    safe,
    file,
    devicesChanged: () => devicesChanged(),
    heard: (p: string) => heard(p),
  };
}

test('a card key seals only after the phone acks it, and rotates after a week while the old one still seals', async () => {
  const r = keyRig();
  assert.equal(r.keys.keyFor('p1'), null);
  await r.keys.refresh();
  assert.equal(r.sent.length, 1);
  const first = r.sent[0][1];
  assert.equal(first.ev, 'push.cardKey');
  assert.match(first.patch.kid, /^[0-9a-f]{16}$/);
  assert.equal(r.keys.keyFor('p1'), null, 'not acked yet');
  await r.keys.ack('p1', 'f'.repeat(16));
  await r.keys.ack('nobody', first.patch.kid);
  assert.equal(r.keys.keyFor('p1'), null);
  await r.keys.ack('p1', first.patch.kid);
  assert.equal(Buffer.from(r.keys.keyFor('p1')).toString('hex'), first.patch.key);
  await r.keys.refresh('p1');
  assert.equal(r.sent.length, 1, 'nothing pending');
  r.state.now += CARD_KEY_ROTATE_MS;
  await r.keys.refresh();
  assert.equal(r.sent.length, 2);
  assert.notEqual(r.sent[1][1].patch.key, first.patch.key);
  assert.equal(Buffer.from(r.keys.keyFor('p1')).toString('hex'), first.patch.key, 'the old key until the new one is acked');
  await r.keys.ack('p1', r.sent[1][1].patch.kid);
  assert.equal(Buffer.from(r.keys.keyFor('p1')).toString('hex'), r.sent[1][1].patch.key);
  // a restart reads the same keys back
  const again = r.make();
  await again.refresh();
  assert.equal(Buffer.from(again.keyFor('p1')).toString('hex'), r.sent[1][1].patch.key);
  assert.ok(!(await fs.readFile(r.file, 'utf8')).includes(r.sent[1][1].patch.key), 'sealed on disk');
  again.stop();
});

test('an un-acked key goes again when the phone speaks, after a while; a removed phone loses its keys; a failed send is retried', async () => {
  const r = keyRig();
  r.state.fail = true;
  await r.keys.refresh();
  await tick();
  assert.ok(recentIgnored().some((e: any) => e.context === 'send the card push key'));
  r.state.fail = false;
  r.devicesChanged();
  await waitFor(() => r.sent.length === 1);
  r.heard('p1');
  await r.keys.refresh();
  assert.equal(r.sent.length, 1, 'too soon');
  r.state.now += RESEND_MS;
  r.heard('p1');
  await waitFor(() => r.sent.length === 2);
  assert.equal(r.sent[1][1].patch.kid, r.sent[0][1].patch.kid);
  await r.keys.ack('p1', r.sent[0][1].patch.kid);
  r.state.pairs = [];
  await r.keys.refresh();
  assert.equal(r.keys.keyFor('p1'), null);
  r.keys.stop();
});

test('with the flag off nothing is read, made or sent; an unreadable file is left as it is', async () => {
  const r = keyRig({ flag: false });
  await r.keys.refresh();
  assert.equal(r.keys.keyFor('p1'), null);
  assert.equal(r.sent.length, 0);
  await assert.rejects(fs.stat(r.file));
  const broken = keyRig();
  await fs.writeFile(broken.file, 'not a sealed file');
  await broken.keys.refresh();
  assert.equal(broken.sent.length, 0);
  assert.equal(await fs.readFile(broken.file, 'utf8'), 'not a sealed file');
  assert.ok(recentIgnored().some((e: any) => e.context === 'keep the card push keys'));
  // entries that are not keys are dropped
  const odd = keyRig();
  await fs.writeFile(
    odd.file,
    odd.safe
      .encryptString(
        JSON.stringify({
          v: 1,
          pairs: { p1: { use: { kid: 'x' }, next: null } },
        }),
      )
      .toString('base64'),
  );
  await odd.keys.refresh();
  assert.equal(odd.keys.keyFor('p1'), null);
});
