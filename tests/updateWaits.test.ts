// electron/updates/waits.cjs: what a Mac's own commands say about a metered network or a low battery.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

let fail = false;
const ran: string[] = [];
mock.module('node:child_process', {
  namedExports: {
    execFile: (command: string, _a: string[], _o: unknown, cb: Function) => {
      ran.push(command);
      cb(fail ? new Error('no such command') : null, "Now drawing from 'Battery Power'\n -InternalBattery-0\t12%;", '');
    },
  },
});
const { machineWaits } = createRequire(import.meta.url)('../electron/updates/waits.cjs');

const mac = (o: { battery?: string; nwi?: string; summaries?: Record<string, string> }) => ({
  platform: 'darwin',
  run: async (command: string, args: string[]) => {
    if (command.endsWith('pmset')) return o.battery ?? '';
    if (command.endsWith('scutil')) return o.nwi ?? '';
    return o.summaries?.[args[1]] ?? '';
  },
});
const onBattery = (percent: number) => `Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t${percent}%; discharging`;

test('on battery below 40 percent a download waits for power; charging or fuller does not', async () => {
  assert.equal(await machineWaits(mac({ battery: onBattery(39) })), 'power');
  assert.equal(await machineWaits(mac({ battery: onBattery(40) })), null);
  assert.equal(await machineWaits(mac({ battery: "Now drawing from 'AC Power'\n 5%; charging" })), null);
  // a battery line without a number tells nothing
  assert.equal(await machineWaits(mac({ battery: "Now drawing from 'Battery Power'" })), null);
});

test('an expensive or constrained network waits for Wi-Fi, behind a VPN too', async () => {
  const nwi = 'Network information\n\nNetwork interfaces: utun4 en0\n';
  for (const flag of ['IsExpensive', 'IsConstrained'])
    assert.equal(await machineWaits(mac({ nwi, summaries: { en0: `  ${flag} : TRUE` } })), 'wifi', flag);
  assert.equal(await machineWaits(mac({ nwi, summaries: { en0: '  IsExpensive : FALSE' } })), null);
});

test('it downloads as before when the system cannot tell', async () => {
  assert.equal(await machineWaits(mac({})), null);
  assert.equal(await machineWaits({ platform: 'linux', run: async () => assert.fail('nothing is run') }), null);
});

test('the real commands are run on a Mac, and a command that fails tells nothing', async () => {
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  try {
    assert.equal(await machineWaits(), 'power');
    fail = true;
    assert.equal(await machineWaits(), null);
    assert.deepEqual(ran.slice(1), ['/usr/bin/pmset', '/usr/sbin/scutil']);
  } finally {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  }
});
