// What main loads at every launch: not the MCP SDK (with zod and ajv), which only a connection, a sign-in or a served
// request needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('loading main puts no file of the MCP SDK into require.cache', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-launch-modules-'));
  const root = path.resolve(import.meta.dirname, '..');
  // Electron stubbed: main's modules load, and startup never begins (whenReady never resolves)
  const script = `
    const Module = require('node:module');
    const anything = () => new Proxy(function () {}, {
      get: (t, k) => k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === 'prototype' ? t.prototype : (t['_' + String(k)] ||= anything()),
      apply: () => anything(), construct: () => anything(),
    });
    const fixed = { getPath: () => ${JSON.stringify(home)}, getAppPath: () => ${JSON.stringify(root)}, getVersion: () => '0.0.0',
      isPackaged: false, whenReady: () => new Promise(() => {}), requestSingleInstanceLock: () => true };
    const app = new Proxy(fixed, { get: (t, k) => (k in t ? t[k] : (t[k] = anything())) });
    const electron = new Proxy({ app }, { get: (t, k) => (k in t ? t[k] : (t[k] = anything())) });
    const load = Module._load;
    Module._load = function (request) { return request === 'electron' ? electron : load.apply(this, arguments); };
    require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});
    const loaded = Object.keys(require.cache);
    process.stdout.write('\\n' + JSON.stringify({
      sdk: loaded.filter((f) => f.includes('@modelcontextprotocol')),
      wired: loaded.filter((f) => /electron[\\\\/](gateway[\\\\/](client|upstream|oauthSignIn|oauthTokens)|momo[\\\\/]mcp[\\\\/]proxy)\\.cjs$/.test(f)).length,
    }));
    process.exit(0);
  `;
  try {
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    const seen = JSON.parse(out.slice(out.lastIndexOf('\n') + 1));
    assert.ok(seen.wired > 0, 'the gateway and MoMo modules are still wired at launch');
    assert.deepEqual(seen.sdk, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
