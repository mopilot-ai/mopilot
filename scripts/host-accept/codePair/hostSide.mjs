// The controlled Mac's side of the code-pairing journey (`--milestone CP`, R2b of #5576): the CLI's own connection to the Host on the machine (the token beside the socket, as the app's local connection proves itself), the person's approval key in software (no native helper exists yet: a P-256 key enrolled with `host.codePair.enrol`, signing the text `host.codePair.approvalText` gives), and the Host service's environment (its launchd plist), which the flags live in.
import crypto from 'node:crypto';
import { APPROVAL_TAG, ENROL_TAG } from '../../../host/src/codePairApproval.mjs';
import { helloParams } from '../../../shared/host/schema.mjs';
import { expect, hostUp } from '../steps.mjs';
import { lineClient } from '../wire.mjs';

/** The Host's launchd agent on a Mac (host/src/install.mjs). */
export const PLIST = '"$HOME/Library/LaunchAgents/ai.mopilot.host.plist"';
const BUDDY = '/usr/libexec/PlistBuddy';
/** Only a flag's name and value of these shapes go into the plist through the shell. */
const ENV_NAME = /^MOPILOT_HOST_[A-Z_]+$/;
const ENV_VALUE = /^[A-Za-z0-9_.-]*$/;

/** A connection of the CLI on the machine: every request carries the token, and the hello is said. @param {any} ctx */
export async function cliSession(ctx) {
  const token = (await ctx.m.run(`cat '${ctx.state.socket}.token'`)).stdout.trim();
  expect(token, 'The Host keeps no CLI token beside its socket.');
  const c = lineClient(ctx.m.open(`nc -U '${ctx.state.socket}'`), { tap: ctx.trace?.tapFor(), fields: { token } });
  const hello = await c.request('host.hello', helloParams());
  expect(hello.features?.includes('codePair'), `The Host does not offer pairing by code (features: ${hello.features}).`);
  return c;
}

/** The Host's code-pairing events on a connection, of one offer. @param {any} c @param {string} offerId @param {string} phase */
export const phaseOf = (c, offerId, phase) => (/** @type {any} */ e) =>
  e.event === 'codePair' && e.offerId === offerId && e.phase === phase;

/** A P-256 key as the helper would hold one (here in software, so `weak`): its point as the Host enrols it, and its signatures (DER, base64). */
export function approvalKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65).toString('base64');
  const sign = (/** @type {string} */ text) => crypto.sign('sha256', Buffer.from(text), privateKey).toString('base64');
  return {
    key,
    sign,
    /** The proof of holding it for this Host's enrolment. @param {string} hostId */
    enrolment: (hostId) => ({ key, weak: true, signature: sign([ENROL_TAG, hostId, key, 'weak'].join('|')) }),
    /** The person's proof of one answer: the text the Host made, signed, after checking it is an approval of this Host. @param {string} text @param {string} hostId */
    approve(text, hostId) {
      const parts = text.split('|');
      expect(
        parts[0] === APPROVAL_TAG && parts[1] === hostId && parts.at(-1) === '1',
        `The text to approve is not an approval of this Host: ${text}`,
      );
      return { sig: sign(text) };
    },
  };
}

/**
 * Sets (a string) or removes (null) variables of the Host service's environment, and starts the service again from its plist so it reads them.
 * @param {any} ctx @param {Record<string, string | null>} env
 */
export async function setHostEnv(ctx, env) {
  const edits = Object.entries(env).map(([name, value]) => {
    expect(ENV_NAME.test(name) && (value === null || ENV_VALUE.test(value)), `Not a Host flag: ${name}=${value}`);
    const drop = `${BUDDY} -c "Delete :EnvironmentVariables:${name}" ${PLIST} 2>/dev/null`;
    return value === null ? `${drop}; true` : `${drop}; ${BUDDY} -c "Add :EnvironmentVariables:${name} string ${value}" ${PLIST}`;
  });
  const before = (await hostUp(ctx)).pid;
  const r = await ctx.m.run(`${edits.join(' && ')} && launchctl unload ${PLIST} && launchctl load ${PLIST}`);
  expect(r.code === 0, `The Host's environment could not be set: ${r.stderr.trim() || r.stdout.trim()}`);
  ctx.state.pid = (await hostUp(ctx, before)).pid;
  const shown = await ctx.m.run(`${BUDDY} -c "Print :EnvironmentVariables" ${PLIST}`);
  // only the Host's own flags: the rest (PATH) says nothing of the run
  return shown.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^MOPILOT_HOST_(?!SUPERVISED)/.test(l))
    .join(', ');
}
