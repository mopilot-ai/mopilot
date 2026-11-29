// Which systems computer use runs on (electron/capabilities/computerPlatforms.cjs): macOS has its helper; Windows says it has none built yet and Linux that it is unavailable, in health, in the helper's start and in the copy every settings surface shows; a helper reachable anyway (the e2e fake) is still used on any system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
// @ts-ignore: plain ESM without declarations
import { CAPABILITY_REASONS } from '../shared/capabilityReasons.mjs';

const require = createRequire(import.meta.url);
const { computerSupport } = require('../electron/capabilities/computerPlatforms.cjs');
const { computerHealth } = require('../electron/capabilities/capabilityHealth.cjs');
const { ComputerHelper } = require('../electron/capabilities/computer.cjs');

const helper = { path: '/A', version: null, installed: false, packaged: true, running: false, error: null };

test('macOS is supported; Windows has no helper built yet; Linux and the rest are unavailable', () => {
  assert.deepEqual(computerSupport('darwin'), { supported: true });
  assert.deepEqual(computerSupport('win32'), {
    supported: false,
    reasonCode: 'computer.windows',
    reason: "MoPilot's computer use on Windows is in preview and turned off.",
    startError: 'computer use on Windows is in preview and turned off',
  });
  assert.equal(computerSupport('linux').reason, "MoPilot's computer use is unavailable on Linux.");
  assert.equal(computerSupport('linux').reasonCode, 'computer.platform');
  assert.equal(computerSupport('freebsd').reason, "MoPilot's computer use is unavailable on this system.");
  assert.equal(computerSupport('freebsd').startError, 'computer use is unavailable on this system');
});

test('health says it on each system, with copy for each reason; on macOS a missing helper is a missing install, not the system', () => {
  for (const platform of ['win32', 'linux']) {
    const h = computerHealth({ enabled: true, helper: { ...helper, platform }, permissions: null });
    assert.deepEqual(
      [h.state, h.usable, h.reasonCode, h.reason, h.fix],
      ['unavailable', false, computerSupport(platform).reasonCode, computerSupport(platform).reason, null],
    );
    assert.ok(CAPABILITY_REASONS[h.reasonCode], h.reasonCode);
  }
  assert.equal(CAPABILITY_REASONS['computer.windows'], 'Computer use on Windows is in preview and turned off.');
  assert.equal(
    computerHealth({ enabled: true, helper: { ...helper, platform: 'darwin' }, permissions: null }).reasonCode,
    'computer.missing',
  );
});

test('the helper is never installed off macOS, whatever is on disk, and its start says why', async () => {
  for (const platform of ['win32', 'linux']) {
    const h = new ComputerHelper({ appPath: '/A', platform, exists: () => true });
    assert.equal(h.installed, false);
    await assert.rejects(h.start(), new RegExp(computerSupport(platform).startError));
  }
  assert.equal(new ComputerHelper({ appPath: '/A', platform: 'darwin', exists: () => true }).installed, true);
});

test('the protocol seam stays open: a helper already listening is used on Windows too, and judged on what it reports', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-seam-'));
  const socketPath = path.join(dir, 'h.sock');
  const server = net.createServer((s) => {
    let line = '';
    s.setEncoding('utf8');
    s.on('data', (chunk) => {
      line += chunk;
      const end = line.indexOf('\n');
      if (end < 0) return;
      const req = JSON.parse(line.slice(0, end));
      line = line.slice(end + 1);
      s.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { pid: 1, version: 'fake', permissions: { accessibility: true, screenRecording: true } } })}\n`,
      );
    });
  });
  await new Promise<void>((r) => server.listen(socketPath, () => r()));
  try {
    const h = new ComputerHelper({ platform: 'win32', connectTo: socketPath });
    assert.equal(h.installed, true);
    assert.equal((await h.start()).version, 'fake');
    const health = computerHealth({
      enabled: true,
      helper: { ...helper, platform: 'win32', installed: true, running: true },
      permissions: { accessibility: true, screenRecording: true },
    });
    assert.equal(health.state, 'ready');
    h.stop();
  } finally {
    server.close();
  }
});
