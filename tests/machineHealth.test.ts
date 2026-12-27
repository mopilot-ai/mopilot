// The Host's `host.health` read behind its feature, and the client that asks an older Host nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { lowKinds, LOW_DISK_BYTES } from '../shared/machineHealth.mjs';
import feature, { MACHINE_HEALTH_METHOD } from '../shared/host/methods/machineHealth.mjs';
import handlers, { readHealth } from '../host/src/methods/machineHealth.mjs';

const require = createRequire(import.meta.url);
const { createMachinePageCalls } = require('../electron/host/machinePageCalls.cjs');

test('a reading is low on disk under 5 GB and on memory when critical', () => {
  assert.deepEqual(lowKinds({ freeDisk: LOW_DISK_BYTES - 1, memoryCritical: true }), ['disk', 'memory']);
  assert.deepEqual(lowKinds({ freeDisk: LOW_DISK_BYTES, memoryCritical: false }), []);
  assert.deepEqual(lowKinds({ freeDisk: null }), []);
  assert.deepEqual(lowKinds(null), []);
});

test('the Host reads its two numbers; a disk or pressure it cannot read says nothing', async () => {
  const statfs = async () => ({ bavail: 2, bsize: 10 });
  assert.deepEqual(await readHealth({ platform: 'darwin', statfs, darwin: async () => 'critical' }), {
    freeDisk: 20,
    memoryCritical: true,
  });
  const broken = await readHealth({
    platform: 'linux',
    statfs: async () => {
      throw new Error('gone');
    },
  });
  assert.equal(broken.freeDisk, null);
  assert.equal(typeof broken.memoryCritical, 'boolean');
  assert.equal(typeof (await readHealth()).memoryCritical, 'boolean');
  assert.equal(typeof (await handlers().handlers[MACHINE_HEALTH_METHOD]()).freeDisk, 'number');
  const wire = feature();
  assert.deepEqual(wire.features, ['machineHealth']);
  assert.deepEqual(wire.methods[MACHINE_HEALTH_METHOD].requires, ['machineHealth']);
  assert.deepEqual(wire.methods[MACHINE_HEALTH_METHOD].parse(), {});
});

test('an older Host is sent nothing but the hello', async () => {
  const sent: string[] = [];
  let features: string[] = [];
  const calls = createMachinePageCalls({
    pairedFor: async () => ({
      call: async (method: string) => {
        sent.push(method);
        return method === 'host.hello' ? { features } : { freeDisk: 1, memoryCritical: false };
      },
      close: () => {},
    }),
  });
  await assert.rejects(calls.health('m'), /older/);
  assert.deepEqual(sent, ['host.hello']);
  features = ['machineHealth'];
  assert.deepEqual(await calls.health('m'), { freeDisk: 1, memoryCritical: false });
});
