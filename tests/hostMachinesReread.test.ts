// The machines list a window asks for (electron/host/machines.cjs) reads a damaged Host registry from its file again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMachines } from './support/hostKeySafe.ts';

test('a window that asks for the machines reads a damaged registry from its file again', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-reread-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'host-registry.json');
  fs.writeFileSync(file, '{ not json');
  const m = createMachines({ dir, allowed: () => true, watch: () => undefined });
  t.after(() => m.dispose());
  assert.equal(m.list({ reread: true }).registryUnreadable, true);
  fs.writeFileSync(file, JSON.stringify({ version: 1, hosts: [{ id: 'h', name: 'box', address: 'me@h' }] }));
  assert.equal(m.list().registryUnreadable, true, 'only a window’s ask reads the file');
  const restored = m.list({ reread: true });
  assert.equal(restored.registryUnreadable, undefined);
  assert.deepEqual(
    restored.machines.map((r: any) => r.name),
    ['box'],
  );
  // a registry read whole is not read again
  fs.writeFileSync(file, '{ not json');
  assert.equal(m.list({ reread: true }).registryUnreadable, undefined);
});
