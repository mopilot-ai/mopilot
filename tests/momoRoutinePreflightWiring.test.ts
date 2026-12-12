// How MoMo's routines see the sources hub in main (electron/app/momoBackground.cjs, #6243): sourcesReady follows the hub, and a routine run's scope keeps only the ready sources behind the momo.routinePreflight flag (off by default, read live).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { world } from './support/momoAppWorld.ts';

const require = createRequire(import.meta.url);
const { setMomoContextProvider } = require('../electron/momo/contract/context.cjs');
const done = async (w: any) => {
  await w.m.close();
  setMomoContextProvider(null);
};

test('routines’ sourcesReady follows the sources hub; its scope filters by readiness only behind momo.routinePreflight (off by default, live)', async () => {
  const w = world({ allowed: true });
  // sourcesReady: unconnected, then connected (sources/hub.cjs ready) — unconditional, not itself flag-gated
  assert.equal(w.m.routines.o.sourcesReady('calendar'), false);
  w.m.sources.hub.connect('calendar');
  assert.equal(w.m.routines.o.sourcesReady('calendar'), true);
  const r = await w.m.routineStore.add(
    { name: 'Morning', prompt: 'x', rrule: 'FREQ=DAILY;BYHOUR=9', sources: ['calendar', 'reminders'] },
    { approved: true },
  );
  w.chats.commit({
    id: 'rr',
    segments: [{ kind: 'claude', nativeId: 'rr', start: 0, count: null }],
    meta: { momo: 'routine', routineId: r!.id },
  });
  // preflightOn: off by default (no override), read fresh each time (not cached)
  assert.equal(w.m.routines.o.preflightOn(), false);
  // the flag off: the hub's scope for a routine's run is exactly its declared sources, as before this flag (#6243) —
  // 'reminders' is still unconnected here, yet it is in scope because the flag is off
  assert.deepEqual(await w.m.sources.hub.scope('rr'), { sources: ['calendar', 'reminders'], name: 'Morning' });
  const { initFlags } = require('../electron/platform/flags.cjs');
  const flags = initFlags({
    file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'momo-flags-')), 'flags.json'),
    url: 'http://127.0.0.1:9/api/flags',
    channel: () => 'stable',
    version: '0.0.0',
    fetch: async () => ({ ok: false }),
    override: { 'momo.routinePreflight': true },
  });
  try {
    assert.equal(w.m.routines.o.preflightOn(), true);
    // the flag on: the hub's scope keeps only the ready sources, not every declared one
    assert.deepEqual(await w.m.sources.hub.scope('rr'), { sources: ['calendar'], name: 'Morning' });
    w.m.sources.hub.connect('reminders');
    assert.deepEqual(await w.m.sources.hub.scope('rr'), { sources: ['calendar', 'reminders'], name: 'Morning' });
  } finally {
    flags.stop();
  }
  await done(w);
});
