// An agent cannot add, change, import or remove an MCP server by itself: the calls that do (gateway add, setEnabled, setAgent, import, connect, signIn, remove) are reachable from a window's IPC only. No tool in main's Registry, no harness adapter and no MoMo or Molly module calls them, and the one place tools come from the gateway (electron/gateway/offer.cjs) registers only a server's own tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { treeFiles } from '../scripts/source-tree.mjs';

// the folder it scans, for the guards in tests/invariantGuards.invariant.test.ts
export const GUARDS = ['electron/'];

const ROOT = path.join(import.meta.dirname, '..');
const CHANGES = 'add|remove|connect|disconnect|restart|signIn|setEnabled|setAgent|importServers|addRule|removeRule|resetRules';
/** Who may call the gateway's changing methods: the gateway itself, its IPC (a window's request) and the composition that opens it. */
const MAY = ['electron/gateway/', 'electron/app/ipc/gateway.cjs', 'electron/app/gatewayWiring.cjs'];

const files = (dir: string): string[] => treeFiles(path.join(ROOT, dir), /\.c?js$/);

test('only a window’s IPC (and the gateway’s own code) calls a method that changes the gateway’s servers', () => {
  const caller = new RegExp(`\\b(?:live\\??\\.gateway|gateway)\\??\\.(?:${CHANGES})\\(`);
  const offenders: string[] = [];
  for (const file of files('electron')) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (MAY.some((m) => rel.startsWith(m))) continue;
    if (caller.test(fs.readFileSync(file, 'utf8'))) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('the gateway’s IPC channels are registered in one file, and the bridge is the only window door to them', () => {
  const scanned = files('electron');
  // a scan that found nothing would pass anything
  assert.ok(scanned.length > 100);
  const owners = scanned
    .filter((f: string) =>
      /['"`]gateway:(add|setEnabled|setAgent|import|importList|connect|signIn|remove)['"`]/.test(fs.readFileSync(f, 'utf8')),
    )
    .map((f: string) => path.relative(ROOT, f).split(path.sep).join('/'))
    .sort();
  assert.deepEqual(owners, ['electron/app/ipc/gateway.cjs', 'electron/bridge/gateway.cjs']);
});

test('the gateway puts only a server’s own tools in the Registry: one registration, under the name the server’s tool was offered by', () => {
  const text = fs.readFileSync(path.join(ROOT, 'electron/gateway/offer.cjs'), 'utf8');
  assert.equal([...text.matchAll(/registry\.register\(/g)].length, 1);
  assert.match(text, /name: t\.offered/);
  // no other gateway module hands the Registry a tool
  for (const file of files('electron/gateway')) {
    if (file.endsWith('offer.cjs')) continue;
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /registry\.register\(/, file);
  }
});
