// The entry of the Chrome extension's settings page (electron/chrome-extension/options.mjs), run as Chrome runs it: on the page's own window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page, tick } from './support/extension-background/fixture.ts';

test('the settings page opens on Connection, reads MoPilot’s settings again as it connects, and Enter in the code field pairs', async (t) => {
  const p = page();
  let status = 'unpaired';
  p.chrome.reply = (m: any) => ({ status, port: null, ...(m.type === 'panel' ? { result: { name: 'Work', sites: [] } } : {}) });
  for (const name of ['document', 'chrome', 'location', 'history'] as const) {
    const own = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: (p.g as any)[name], configurable: true, writable: true });
    t.after(() => (own ? Object.defineProperty(globalThis, name, own) : delete (globalThis as any)[name]));
  }
  const sent = (type: string) =>
    p.chrome.log.filter((l: any) => l[0] === 'runtime.sendMessage' && l[1].type === type).map((l: any) => l[1]);
  await import('../electron/chrome-extension/options.mjs');
  await tick();
  assert.equal(p.els['connection-tab'].attrs['aria-selected'], 'true');
  const reads = sent('panel').length;
  status = 'connected';
  p.chrome.runtime.onMessage.fire({ type: 'panelEvent', event: { kind: 'status' } });
  await tick();
  await tick();
  assert.equal(sent('panel').length, reads + 1, 'the settings are read again');
  p.els.code.value = 'the code';
  p.els.code.listeners.keydown({ key: 'a' });
  p.els.code.listeners.keydown({ key: 'Enter', isComposing: true });
  assert.deepEqual(sent('pair'), [], 'typing pairs nothing');
  p.els.code.listeners.keydown({ key: 'Enter' });
  await tick();
  assert.deepEqual(sent('pair'), [{ type: 'pair', code: 'the code' }]);
});
