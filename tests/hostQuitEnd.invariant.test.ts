// The quit is final for Host's tunnels: every pool in electron/host that offers `closeAll` (what losing Host access uses, and access can return) also offers `end`, and the machines service ends its pool at dispose instead of only closing it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const HOST = path.join(import.meta.dirname, '..', 'electron', 'host');
const read = (name: string) => fs.readFileSync(path.join(HOST, name), 'utf8');

test('I: a tunnel pool that has closeAll has an end, and dispose ends the pool', () => {
  const pools = fs.readdirSync(HOST).filter((f) => f.endsWith('.cjs') && /^\s*closeAll(?:\s*[:,]|\(\)\s*\{)/m.test(read(f)));
  assert.deepEqual(
    pools.sort(),
    ['localHost.cjs', 'relayPaths.cjs', 'sshTunnel.cjs'],
    'a new pool with closeAll is named here, with its end',
  );
  for (const f of pools) assert.match(read(f), /^\s*end(?:\s*:|\(\)\s*\{)/m, `${f} has closeAll but no end`);
  const machines = read('machines.cjs');
  assert.match(machines, /pool\.end\?\.\(\)/, 'dispose ends the pool');
  assert.doesNotMatch(machines, /pool\.closeAll/, 'dispose never only closes it');
});

test('I: a program ends with the app through endsWithProcess, which also ends one started after the exit event; no other file hangs a kill on that event', () => {
  const electron = path.join(HOST, '..');
  const hooked = fs
    .readdirSync(electron, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.cjs') && /process\s*\.\s*\w+\(\s*['"]exit['"]/.test(fs.readFileSync(path.join(electron, f), 'utf8')))
    .map((f) => f.split(path.sep).join('/'));
  // chats.cjs writes the files still held in memory: nothing it starts there can run on
  assert.deepEqual(hooked.sort(), ['platform/chats.cjs', 'platform/endsWithProcess.cjs']);
});
