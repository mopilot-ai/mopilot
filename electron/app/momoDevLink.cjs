// The scripted home's machine link in a dev run (#5474): the app's real "Allow MoMo to use <machine>" steps (electron/host/momoMachineLink.cjs) over scripted Hosts and a scripted relay lane that keeps every frame it is sent, so a journey can see the relay half (`homelink.add` on Allow, `homelink.remove` on Remove and on Allow again after a move). Dev runs only; no socket, no secret leaves the process.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMomoMachineLink } = require('../host/momoMachineLink.cjs');
const { writeAtomic } = require('../platform/fsutil.cjs');

/** The scripted home's machines (shared/momoHomeFake.mjs), by id. */
const NAMES = { studio: 'Studio', mac: 'This Mac', mini: 'Mac mini', 'ssh:runner@localhost': 'Runner', cloud: 'Cloud machine' };

/** A machine's id on the scripted relay. @param {string} id */
const relayIdOf = (id) => `h_${Buffer.from(id).toString('base64url').padEnd(16, 'A')}`;

/**
 * @param {{ dir?: string }} [o] where the kept links go (a fresh temporary folder by default)
 * @returns {{ link: ReturnType<typeof createMomoMachineLink>, frames: () => { t: string, link: string, home?: string, target?: string }[] }}
 */
function createDevMachineLink({ dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-dev-link-')) } = {}) {
  /** @type {{ t: string, link: string, home?: string, target?: string }[]} */
  const frames = [];
  // Runner was allowed from Studio, and Cloud machine while MoMo lived on This Mac: allowing Cloud again from Studio must cut that link first
  const links = {
    'studio\nssh:runner@localhost': { link: 'p_scriptedRunnerLink', fingerprint: 'c'.repeat(64) },
    'mac\ncloud': { link: 'p_scriptedOldCloudLink', fingerprint: 'e'.repeat(64) },
  };
  writeAtomic(path.join(dir, 'momo-machine-links.json'), JSON.stringify({ links }), undefined, 0o600);
  /** @type {Record<string, (p: any) => unknown>} */
  const answers = {
    'host.momoLink': (p) => (p.op === 'key' ? { publicKey: 'scriptedHomeKeyAAAAAAAAAAAA' } : { ok: true }),
    'host.challenge': () => ({ hostId: '0'.repeat(32) }),
    'host.clientAdd': () => ({ fingerprint: 'd'.repeat(64) }),
    'host.clientRemove': () => ({ removed: true }),
  };
  const link = createMomoMachineLink({
    machines: {
      list: () => ({ machines: Object.entries(NAMES).map(([id, name]) => ({ id, name })) }),
      row: (id) => ({ address: id }),
      session: async () => ({ call: async (method, params) => answers[method](params), close: () => undefined }),
    },
    relay: () => ({
      hostIdOf: relayIdOf,
      lane: {
        whenOpen: async () => undefined,
        request: async (/** @type {any} */ m) => {
          frames.push({ t: m.t, link: m.link, ...(m.home ? { home: m.home, target: m.target } : {}) });
          return { t: 'ok', op: m.t, link: m.link };
        },
      },
    }),
    hello: async () => undefined,
    dir,
    flagOn: () => true,
  });
  return { link, frames: () => frames.map((f) => ({ ...f })) };
}

module.exports = { createDevMachineLink, relayIdOf };
