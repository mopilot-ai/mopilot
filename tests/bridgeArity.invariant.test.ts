// The window.native bridge forwards as many arguments as main's handler takes: a shorter count drops the rest silently (the model config of Pay with "Your own provider" never reached main).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { buildApi, loadBridge } = require('../electron/bridge/spec.cjs');
const ROOT = path.resolve(import.meta.dirname, '..');

test('the chosen model config reaches main with the mode', async () => {
  const sent: unknown[][] = [];
  const api = buildApi(loadBridge(), {
    ipcRenderer: { sendSync: () => 'lease', invoke: async (...args: unknown[]) => void sent.push(args) },
    webUtils: {},
  });
  await api.claude.setAuthMode('routed', 'c2');
  assert.deepEqual(sent, [['claude:setAuthMode', 'routed', 'c2']]);
});

test('no bridge call forwards fewer arguments than its handler names', () => {
  const forwards = new Map<string, { count: number; leased: boolean }>();
  const walk = (spec: Record<string, any>) => {
    for (const v of Object.values(spec)) {
      if (typeof v.kind !== 'string') walk(v);
      else if (typeof v.params === 'number') forwards.set(v.channel, { count: v.params, leased: !!v.ownerChannel });
    }
  };
  walk(loadBridge());
  const short: string[] = [];
  let checked = 0;
  for (const file of fs.readdirSync(path.join(ROOT, 'electron'), { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.cjs') || file.includes('node_modules')) continue;
    const source = fs.readFileSync(path.join(ROOT, 'electron', file), 'utf8');
    // ipcMain.handle('channel', (event, a, b) => …) and the same shape under another helper's name
    for (const m of source.matchAll(/(?:handle|on)\(\s*'([\w:.-]+)',\s*(?:async\s*)?\(([^()]*)\)\s*=>/g)) {
      const spec = forwards.get(m[1]);
      const names = m[2]
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\{[^}]*\}/g, 'x')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      if (!spec || names.some((n) => n.startsWith('...'))) continue;
      checked++;
      const takes = names.length - 1 - (spec.leased ? 1 : 0);
      if (takes > spec.count) short.push(`${m[1]}: forwards ${spec.count}, electron/${file} takes ${takes}`);
    }
  }
  assert.ok(checked > 500, `only ${checked} handlers were read`);
  assert.deepEqual(short, []);
});
