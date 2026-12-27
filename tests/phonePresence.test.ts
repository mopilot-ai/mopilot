// The phone's presence rules: what a relay hello and its events say of a computer, an event heard during a connect, and the line a computer shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isMacPresence,
  joinedPeer,
  presenceAcrossConnect,
  presenceFromEvent,
  presenceFromHello,
  presenceLine,
} from '../mobile/src/presence.ts';

test('presence follows the relay hello and events, and last seen is the last moment the computer was there', () => {
  const hello = {
    pairs: [
      { pair: 'a', joined: true, peerOnline: true, presence: 'online' },
      { pair: 'b', joined: true, peerOnline: false },
      { pair: 'c', joined: false },
      null,
      { pair: 7 },
    ],
  };
  const first = presenceFromHello({}, hello, 1000);
  assert.deepEqual(first, { a: { state: 'online', lastSeen: 1000 }, b: { state: 'gone', lastSeen: null } });
  assert.equal(presenceFromHello(first, { pairs: 'x' }, 5), first, 'a hello without pairs changes nothing');
  assert.equal(presenceFromHello(first, undefined, 5), first);
  const asleep = presenceFromEvent(first, 'a', 'sleeping', 2000, 3000);
  assert.deepEqual(asleep.a, { state: 'sleeping', lastSeen: 2000 }, 'the relay says when it went away');
  assert.deepEqual(presenceFromEvent(asleep, 'a', 'gone', undefined, 4000).a, { state: 'gone', lastSeen: 2000 }, 'keeps the earlier time');
  assert.deepEqual(presenceFromEvent({}, 'z', 'gone', 'bad', 4000).z, { state: 'gone', lastSeen: null });
  assert.deepEqual(presenceFromEvent(asleep, 'a', 'online', 1, 9000).a, { state: 'online', lastSeen: 9000 });
  assert.equal(presenceFromEvent(first, 'a', 'napping', 1, 1), first, 'an unknown state is ignored');
  // the phone was away when the computer went to sleep: the relay knows since when, an older one does not say
  const sleeps = (presenceAt?: unknown) => ({ pairs: [{ pair: 'a', joined: true, presence: 'sleeping', presenceAt }] });
  assert.deepEqual(presenceFromHello(asleep, sleeps(777), 9).a, { state: 'sleeping', lastSeen: 777 });
  assert.deepEqual(presenceFromHello(asleep, sleeps(), 9).a, { state: 'sleeping', lastSeen: asleep.a.lastSeen });
  assert.deepEqual(presenceFromHello(asleep, { pairs: [{ pair: 'a', joined: true, presence: 'gone' }] }, 9).a, {
    state: 'gone',
    lastSeen: 2000,
  });
  assert.equal(isMacPresence('online') && !isMacPresence('x'), true);
});

test('an event heard during a connect wins over its hello; without begin, or once applied, the hello decides (#3248)', () => {
  const hello = {
    pairs: [
      { pair: 'a', joined: true, peerOnline: true, presence: 'online' },
      { pair: 'b', joined: true, presence: 'online' },
    ],
  };
  const across = presenceAcrossConnect();
  assert.deepEqual(across.hello({}, hello, 10).a, { state: 'online', lastSeen: 10 }, 'no begin: nothing was heard');
  across.begin();
  let map = across.event({}, 'a', 'gone', 7, 20);
  map = across.event(map, 'b', 'napping', 7, 20);
  map = across.hello(map, hello, 30);
  assert.deepEqual(map.a, { state: 'gone', lastSeen: 7 });
  assert.deepEqual(map.b, { state: 'online', lastSeen: 30 }, 'an unknown state was not heard');
  // applied once: a later hello with no begin is the relay's word again
  assert.deepEqual(across.hello(map, hello, 40).a, { state: 'online', lastSeen: 40 });
  assert.equal(across.event(map, 'a', 'gone', 1, 1).a.state, 'gone', 'an event outside a connect still applies');
  assert.deepEqual(joinedPeer(hello, 'a'), hello.pairs[0]);
  assert.equal(joinedPeer({ pairs: [{ pair: 'a', joined: false }] }, 'a'), undefined);
  assert.equal(joinedPeer(null, 'a'), undefined);
  assert.equal(joinedPeer({ pairs: 'x' }, 'a'), undefined);
});

test('the presence line says what the computer is doing and when it was last there', () => {
  const now = 10 * 3600_000;
  assert.equal(presenceLine(undefined, now), null);
  assert.equal(presenceLine({ state: 'online', lastSeen: now }, now), 'Online');
  assert.equal(presenceLine({ state: 'sleeping', lastSeen: null }, now), 'Asleep');
  assert.equal(presenceLine({ state: 'gone', lastSeen: now - 5000 }, now), 'Not reachable · last seen just now');
  assert.equal(presenceLine({ state: 'gone', lastSeen: now - 5 * 60000 }, now), 'Not reachable · last seen 5 min ago');
  assert.equal(presenceLine({ state: 'sleeping', lastSeen: now - 3 * 3600_000 }, now), 'Asleep · last seen 3 h ago');
  assert.equal(presenceLine({ state: 'gone', lastSeen: now - 50 * 3600_000 }, now), 'Not reachable · last seen 2 d ago');
  assert.equal(
    presenceLine({ state: 'gone', lastSeen: now + 9999 }, now),
    'Not reachable · last seen just now',
    'a clock ahead is not negative',
  );
});
