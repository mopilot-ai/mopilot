// Updating the Host of a machine with no ssh (added by command, #6151) over its paired session: the app takes MoPilot's published Host release of its own version (releaseSource.cjs), signs a manifest for that Host over the released archive, sends both signatures and the archive in chunks (shared/host/selfUpdate.mjs), and commits. A dropped relay goes on from the byte the Host has; the Host verifies everything itself and restarts once idle.
const { fs } = require('../platform/ports/fs.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { userError } = require('../../shared/userError.mjs');
const { helloParams } = require('../../shared/host/schema.mjs');
const { CORE_BUILDS } = require('../../shared/host/coreBuild.mjs');
const { SELF_UPDATE_FEATURE, SESSION_ARCHIVE, UPDATE_CHUNK_BYTES } = require('../../shared/host/selfUpdate.mjs');
const { HOST_CLI } = require('./installCommands.cjs');
const { RESTART_UNCONFIRMED } = require('./updateStates.cjs');

/** How many times a dropped connection is opened again within one update. */
const RECONNECTS = 3;
/** How long the relay is given to come back before the next try. */
const RETRY_MS = 3000;
const pause = (/** @type {number} */ ms) => new Promise((resolve) => clock.setTimeout(resolve, ms));
/** How long one chunk, and the Host's checking of the whole update, may take over a relay. */
const CHUNK_MS = 60_000;
const COMMIT_MS = 4 * 60_000;
/** The command, run on the machine, that lets this app update its Host over the relay. */
const ALLOW_COMMAND = `${HOST_CLI} relay-update on`;

/** The Host cannot be updated from here until something is done on the machine: `command` is the line to run there, none when only Add by command installs a new enough Host. @param {string} message @param {string} [command] */
const needsMachine = (message, command) => Object.assign(new Error(message), { code: 'update_by_command', ...(command && { command }) });
const refused = (/** @type {string} */ message) => Object.assign(new Error(message), { code: 'update_failed' });
/** A refusal the Host made carries its code; a connection that went has none of the Host's. @param {any} e */
const dropped = (e) => e?.code === undefined || e.code === 'host_unreachable';

/**
 * @param {object} o
 * @param {{ id: string, address: string }} o.record
 * @param {(record: any) => Promise<{ call: (method: string, params?: object, opts?: { timeoutMs?: number }) => Promise<any>, close: () => void }>} o.session
 * @param {(build: string) => Promise<{ file: string, sha256: string, version: string, release: string, signature: string }>} o.release MoPilot's released Host for a core build, verified
 * @param {(facts: any) => string} o.sign the app's signature of a manifest's facts
 * @param {object} o.facts the manifest's facts the app decides: `hostId`, `validMs`, and a key change's fields
 * @param {string} o.facts.hostId @param {number} o.facts.validMs @param {{ keyId?: string, nextKey?: string, revoke?: string[] }} [o.facts.change]
 * @param {() => void} o.check throws once the machine, the key or this update's ownership changed
 * @param {(percent: number) => void} [o.progress] how much of the archive the machine has
 * @returns {Promise<{ version: string, output: string }>}
 */
async function updateOverSession({ record, session, release, sign, facts, check, progress = () => undefined }) {
  /** @type {Awaited<ReturnType<typeof session>> | null} */
  let held = null;
  const close = () => {
    held?.close();
    held = null;
  };
  const open = async () => {
    check();
    held = await session(record);
    check();
    const hello = await held.call('host.hello', helloParams());
    check();
    if (!Array.isArray(hello?.features) || !hello.features.includes(SELF_UPDATE_FEATURE))
      throw needsMachine('This computer’s Host is too old to be updated from here. Run the Add by command line on it once.');
    return held;
  };
  /** One request, its answer taken only while this update still owns the machine. @param {string} method @param {object} [params] @param {number} [timeoutMs] */
  const ask = async (method, params, timeoutMs) => {
    const s = held ?? (await open());
    const answer = await s.call(method, params, timeoutMs ? { timeoutMs } : undefined);
    check();
    return answer;
  };
  /** The whole update, from asking the machine what it is to its answer to the commit. */
  const whole = async () => {
    await open();
    const info = await ask('host.updateInfo');
    if (info?.allowed !== true)
      throw needsMachine('Updating over the relay is off on that computer. Run this there once, then try again.', ALLOW_COMMAND);
    if (!CORE_BUILDS.includes(info.build))
      throw refused(`MoPilot has no Host build for this computer (${String(info.build).slice(0, 40)}).`);
    if (info.release !== true) throw refused('That computer’s Host takes no update over the relay: it has no MoPilot release key.');
    const built = await release(info.build);
    check();
    const bytes = fs.readFileSync(built.file);
    const now = clock.now();
    const signed = {
      version: built.version,
      sha256: built.sha256,
      url: SESSION_ARCHIVE,
      hostId: facts.hostId,
      // newer than anything the machine took, whatever this Mac's clock says
      seq: Math.max(now, Number.isSafeInteger(info.floor?.seq) ? info.floor.seq + 1 : 0),
      notAfter: now + facts.validMs,
      ...facts.change,
    };
    const manifest = JSON.stringify({ ...signed, signature: sign(signed) });
    /** Sends the offer and the archive, again from the Host's byte when the connection drops. @param {number} reconnects how many were made @returns {Promise<{ version: string, output: string }>} */
    const send = async (reconnects) => {
      try {
        const begun = await ask('host.updateBegin', {
          manifest,
          release: built.release,
          releaseSignature: built.signature,
          size: bytes.length,
        });
        let offset = begun.offset;
        let stalls = 0;
        while (offset < bytes.length) {
          progress(Math.floor((offset / bytes.length) * 100));
          const data = bytes.subarray(offset, offset + UPDATE_CHUNK_BYTES).toString('base64');
          const next = (await ask('host.updateChunk', { uploadId: begun.uploadId, offset, data }, CHUNK_MS)).offset;
          if (!Number.isSafeInteger(next) || next > bytes.length || (next <= offset && ++stalls > RECONNECTS))
            throw refused('The computer is not keeping the update. Try again.');
          offset = next;
        }
        progress(100);
        let done;
        try {
          done = await ask('host.updateCommit', { uploadId: begun.uploadId }, COMMIT_MS);
        } catch (e) {
          check();
          if (!dropped(e)) throw e;
          // it may have taken it: the row's next answer from the Host says which build it runs
          throw Object.assign(
            new Error('The connection ended while the computer was checking the update. Try again if it stays out of date.'),
            {
              code: RESTART_UNCONFIRMED,
            },
          );
        }
        return { version: built.version, output: done?.state ?? '' };
      } catch (e) {
        check();
        if (!dropped(e) || /** @type {any} */ (e).code === RESTART_UNCONFIRMED || reconnects >= RECONNECTS) throw e;
        noteIgnored('send an update over the relay, again', e);
        close();
        await pause(RETRY_MS);
        check();
        return send(reconnects + 1);
      }
    };
    return send(0);
  };
  return whole()
    .catch((e) => {
      check();
      throw Object.assign(new Error(userError(e)), {
        code: typeof e?.code === 'string' ? e.code : 'update_failed',
        ...(typeof e?.command === 'string' && { command: e.command }),
        // nothing is left to say once the machine runs this version anyway (another Mac may have sent it)
        settles: true,
      });
    })
    .finally(close);
}

module.exports = { updateOverSession, ALLOW_COMMAND, RECONNECTS, RETRY_MS };
