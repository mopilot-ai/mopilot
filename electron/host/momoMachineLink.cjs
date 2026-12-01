// "Allow MoMo to use <machine>" and its Remove (#5474, behind `momo.hostLink`): with its own paired connections to both Hosts the app reads MoMo's key at the home, makes the link and its secret, tells the relay the home may reach the target, gives the target the key with the link (pinning the target's Host id first), and tells the home the machine. A step that fails takes back the steps before it. The secret goes only to the two Hosts, in request bodies: never to a log, a window, a file or a command line.
const crypto = require('node:crypto');
const path = require('node:path');
const { readJson, writeAtomic } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** @param {number} n */
const b64url = (n) => crypto.randomBytes(n).toString('base64url');

/** @typedef {{ call: (method: string, params?: object) => Promise<any>, close: () => void }} Session */
/** @typedef {{ link: string, fingerprint: string }} Kept what Remove needs later (no secret) */

/**
 * @param {object} o
 * @param {{ list: () => { machines: any[] }, row: (id: string) => any, session: (id: string) => Promise<Session> }} o.machines the machines service (machines.cjs)
 * @param {() => ({ hostIdOf: (destination: string) => string | null, lane: { whenOpen: () => Promise<unknown>, request: (m: object) => Promise<any> } } | null)} o.relay the relay paths (relayPaths.cjs); null without a relay
 * @param {(session: Session, method: string) => Promise<unknown>} o.hello the protocol's hello, checked against the request that follows (helloFirst.cjs)
 * @param {string} o.dir the app's data folder, where the links made here are kept for Remove
 * @param {() => boolean} o.flagOn the `momo.hostLink` flag
 * @param {(bytes: number) => string} [o.random] random bytes as base64url (a test's own)
 * @param {(context: string, error: unknown) => void} [o.note] where a failure that is not the caller's answer is noted
 */
function createMomoMachineLink({ machines, relay, hello, dir, flagOn, random = b64url, note = noteIgnored }) {
  const file = path.join(dir, 'momo-machine-links.json');
  /** @returns {Record<string, Kept>} */
  const kept = () => {
    const f = readJson(file);
    return f && typeof f.links === 'object' && f.links ? f.links : {};
  };
  /** @param {string} key @param {Kept | null} value */
  const keep = (key, value) => {
    const { [key]: _old, ...rest } = kept();
    writeAtomic(file, JSON.stringify({ links: value ? { ...rest, [key]: value } : rest }), undefined, 0o600);
  };
  const keyOf = (/** @type {string} */ home, /** @type {string} */ target) => `${home}\n${target}`;
  const nameOf = (/** @type {string} */ id) => machines.list().machines.find((m) => m.id === id)?.name ?? 'that machine';

  /** One paired connection to a machine's Host, past the hello for `method`. @param {string} id @param {string} method */
  const open = async (id, method) => {
    const s = await machines.session(id);
    try {
      await hello(s, method);
      return s;
    } catch (error) {
      s.close();
      throw error;
    }
  };

  /** An error without the secret in its words, whatever a Host or the relay said. @param {unknown} error @param {string} secret */
  const scrub = (error, secret) => {
    const e = /** @type {any} */ (error);
    return Object.assign(new Error(String(e.message).split(secret).join('…')), { code: e.code });
  };

  /**
   * The relay's refusal in words a person can act on (allow or remove), keeping its code; any other failure as it came.
   * @param {unknown} error @param {string} target @param {'allow' | 'remove'} doing
   */
  const relayWords = (error, target, doing) => {
    const e = /** @type {any} */ (error);
    const words = {
      unknown_host: 'That machine isn’t connected to your MoPilot account’s relay.',
      forbidden:
        doing === 'allow'
          ? `Only the Mac that added ${nameOf(target)} can allow MoMo there.`
          : `Only the Mac that added ${nameOf(target)} can remove it from MoMo.`,
      link_exists: `MoMo already has a link to ${nameOf(target)}. Remove it, then allow it again.`,
    }[/** @type {string} */ (e.code)];
    return words ? Object.assign(new Error(words), { code: e.code }) : error;
  };

  /**
   * The links an earlier Allow made to this machine (from a home MoMo has since moved from, or this one before): each is cut at the relay and its key
   * removed on the machine before a new one is made, so a home MoMo left can reach it no more. One that cannot be cut stops the Allow, in words, and stays kept.
   * @param {string} target @param {{ request: (m: object) => Promise<any> }} lane
   */
  const cutOld = async (target, lane) => {
    for (const [key, old] of Object.entries(kept()).filter(([k]) => k.endsWith(`\n${target}`))) {
      await lane.request({ t: 'homelink.remove', link: old.link }).catch((error) => {
        throw relayWords(error, target, 'allow');
      });
      const t = await open(target, 'host.clientRemove');
      try {
        await t.call('host.clientRemove', { fingerprint: old.fingerprint });
      } catch (error) {
        throw new Error(`${nameOf(target)} didn’t drop MoMo’s old key: ${/** @type {Error} */ (error).message}`);
      } finally {
        t.close();
      }
      keep(key, null);
    }
  };

  /** The relay, open, and both machines' ids on it. @param {string} home @param {string} target */
  const relayIds = async (home, target) => {
    const paths = relay();
    if (!paths) throw new Error('No relay is set up, so MoMo can’t reach other machines.');
    const ids = [home, target].map((id) => paths.hostIdOf(machines.row(id)?.address));
    const missing = [home, target].find((_, i) => !ids[i]);
    if (missing) throw new Error(`${nameOf(missing)} isn’t reachable through the relay yet.`);
    await paths.lane.whenOpen();
    return { lane: paths.lane, homeRelay: /** @type {string} */ (ids[0]), targetRelay: /** @type {string} */ (ids[1]) };
  };

  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  const settled = () => undefined;
  /** One change at a time: two windows never interleave their steps. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  const serial = (fn) => {
    const run = tail.then(fn);
    // the next one waits for this one to end either way; this one's caller hears how it ended
    tail = run.then(settled, settled);
    return run;
  };

  /** @param {{ home: string, target: string }} which */
  async function allow({ home, target }) {
    if (!flagOn()) throw new Error('MoMo can’t use other machines yet.');
    if (home === target) throw new Error('MoMo already runs on that machine.');
    const { lane, homeRelay, targetRelay } = await relayIds(home, target);
    await cutOld(target, lane);
    const link = `p_${random(16)}`;
    const secret = random(32);
    const h = await open(home, 'host.momoLink');
    try {
      const { publicKey } = await h.call('host.momoLink', { op: 'key' });
      await lane.request({ t: 'homelink.add', home: homeRelay, target: targetRelay, link }).catch((error) => {
        throw relayWords(error, target, 'allow');
      });
      /** @type {string | null} */
      let fingerprint = null;
      try {
        const t = await open(target, 'host.clientAdd');
        try {
          const { hostId } = await t.call('host.challenge');
          const name = `MoMo on ${nameOf(home)}`;
          ({ fingerprint } = await t.call('host.clientAdd', {
            kind: 'home',
            publicKey,
            name,
            link: { id: link, home: homeRelay, secret },
          }));
          const machine = { id: target, name: nameOf(target), link: `mhl1:${link}.${homeRelay}.${secret}`, hostId };
          await h.call('host.momoLink', { op: 'allow', machine });
        } catch (error) {
          if (fingerprint)
            await t.call('host.clientRemove', { fingerprint }).catch((e) => note('take MoMo’s key back from a machine', scrub(e, secret)));
          throw error;
        } finally {
          t.close();
        }
      } catch (error) {
        await lane.request({ t: 'homelink.remove', link }).catch((e) => note('take back MoMo’s relay link', scrub(e, secret)));
        throw error;
      }
      keep(keyOf(home, target), { link, fingerprint: /** @type {string} */ (fingerprint) });
    } catch (error) {
      throw scrub(error, secret);
    } finally {
      h.close();
    }
    return { allowed: true };
  }

  /**
   * The relay is asked first to cut the link; then each step is tried, one that cannot be done now (the machine offline) is noted and the rest still go. The link
   * stays kept until the relay let go of it, and a relay that would not is said in words once the rest is done.
   * @param {{ home: string, target: string }} which
   */
  async function remove({ home, target }) {
    const was = kept()[keyOf(home, target)] ?? null;
    /** @type {unknown} */
    let relayFailed = null;
    if (was) {
      const lane = relay()?.lane;
      try {
        if (!lane) throw new Error('No relay is set up, so MoMo’s link there can’t be taken back.');
        await lane.request({ t: 'homelink.remove', link: was.link });
      } catch (error) {
        relayFailed = relayWords(error, target, 'remove');
      }
    }
    /** @type {string[]} */
    const unreached = [];
    /** @param {string} id @param {string} what @param {(s: Session) => Promise<unknown>} fn */
    const on = async (id, what, fn) => {
      try {
        const s = await open(id, what);
        try {
          await fn(s);
        } finally {
          s.close();
        }
      } catch (error) {
        unreached.push(id);
        note('take MoMo’s use of a machine back', error);
      }
    };
    await on(home, 'host.momoLink', (s) => s.call('host.momoLink', { op: 'disallow', id: target }));
    if (was) await on(target, 'host.clientRemove', (s) => s.call('host.clientRemove', { fingerprint: was.fingerprint }));
    if (relayFailed) throw relayFailed;
    if (was) keep(keyOf(home, target), null);
    return { removed: true, unreached: unreached.map(nameOf) };
  }

  return {
    /** @param {{ home: string, target: string }} which */
    allowMachine: (which) => serial(() => allow(which)),
    /** @param {{ home: string, target: string }} which */
    removeMachine: (which) => serial(() => remove(which)),
  };
}

module.exports = { createMomoMachineLink };
