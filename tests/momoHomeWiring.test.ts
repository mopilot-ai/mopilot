// The app's wiring of MoMo's home with "Allow MoMo to use <machine>" (electron/app/momoHomeWiring.cjs, #5474): the home is started with the protocol's hello and a machine link over the same machines and the relay paths the machines service was made with; the link follows the `momo.hostLink` flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const attached: any[] = [];
// the home service itself is not started here (its own tests start it): what it is given is what this wiring decides
const servicePath = require.resolve('../electron/momo/homeService.cjs');
const attachMomoHome = (...args: any[]) => {
  attached.push(args);
  return () => undefined;
};
require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: { attachMomoHome } } as any;
const { momoHomeWiring } = require('../electron/app/momoHomeWiring.cjs');
const { sayHello } = require('../electron/host/helloFirst.cjs');

test('the home gets the hello and a machine link over the machines; the link reads the relay paths made for them, and is off with the flag', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-home-wiring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const d = { app: { getPath: () => dir } };
  const wiring = momoHomeWiring();
  const machines = {
    list: () => ({ machines: [] }),
    row: () => undefined,
    session: async () => {
      throw new Error('offline');
    },
  };
  const wake = async () => undefined;
  const stop = wiring.attach(machines, d, { wake });
  assert.equal(typeof stop, 'function');
  const [given, givenD, more] = attached[0];
  assert.equal(given, machines);
  assert.equal(givenD, d);
  assert.equal(more.hello, sayHello);
  assert.equal(more.wake, wake);
  // `momo.hostLink` is off by default: Allow is refused before anything is asked
  await assert.rejects(() => more.momoLink.allowMachine({ home: 'a', target: 'b' }), /can’t use other machines/);
  // a link kept from before is taken back as far as it can be: with no relay paths made yet it stays kept, and that is said
  fs.writeFileSync(path.join(dir, 'momo-machine-links.json'), JSON.stringify({ links: { 'a\nb': { link: 'p_x', fingerprint: 'f' } } }));
  await assert.rejects(() => more.momoLink.removeMachine({ home: 'a', target: 'b' }), /No relay is set up/);
  assert.match(fs.readFileSync(path.join(dir, 'momo-machine-links.json'), 'utf8'), /p_x/);
  // the relay paths the machines service is made with are the ones the link reads
  const paths = wiring.relayPaths({ app: { getPath: () => dir } }, null);
  t.after(() => paths.dispose());
  assert.equal(paths.hostIdOf('nowhere'), null);
});
