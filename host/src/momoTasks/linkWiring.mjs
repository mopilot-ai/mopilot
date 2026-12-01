// MoMo's parts at the Host's start (#5474): its home, what a home on another machine may do here (the gate), and the relay side of the Host-to-Host link, only while `momo.hostLink` is on: as a target, a home's relay link is kept with its key and forgotten when the key goes (by any path, the switch on or off); as a home, the tasks service dials other machines through this Host's own relay credentials.
import { hostLinkOn } from '../hostLinkFlag.mjs';
import { homeGateFor } from '../homeGate.mjs';
import { momoHomeFor } from '../momoWiring.mjs';
import { createRelayDialler } from './relayDialler.mjs';

/**
 * @param {object} o
 * @param {Record<string, string | undefined>} [o.env]
 * @param {{ hostId: () => string, onForgotten: (fn: (fingerprint: string, kind: string, link?: string) => void) => void }} o.pairing
 * @param {{ keepHomeLink: (fp: string, link: any, hostId: string) => void, forgetHomeLink: (fp: string) => boolean, credentialOf: (id: string) => { relayUrl: string, secret: string } | null }} o.relayLinks
 * @param {{ service: (id: string) => unknown } | null | undefined} o.momo
 * @param {(message: string) => void} o.report
 * @param {Parameters<typeof createRelayDialler>[0]['createSocket']} [o.createSocket]
 * @returns {{ homeLanes?: { keep: (fingerprint: string, link: import('./linkRoot.mjs').HomeLink) => void } }}
 */
export function wireHostLink({ env = process.env, pairing, relayLinks, momo, report, createSocket }) {
  // a removed home key's lane is forgotten whether or not the switch is on now: a lane kept while it was on never outlives its key
  pairing.onForgotten((fingerprint, kind) => {
    if (kind !== 'home') return;
    try {
      relayLinks.forgetHomeLink(fingerprint);
    } catch (error) {
      report(`MoMo link: could not forget a removed home's relay link: ${error instanceof Error ? error.message : error}`);
    }
  });
  if (!hostLinkOn(env)) return {};
  const tasks = /** @type {any} */ (momo?.service('tasks'));
  tasks?.bindHostLink(createRelayDialler({ credentialOf: (id) => relayLinks.credentialOf(id), createSocket }));
  return { homeLanes: { keep: (fingerprint, link) => relayLinks.keepHomeLink(fingerprint, link, pairing.hostId()) } };
}

/**
 * The serve entry's MoMo parts in one call: the home, the gate a home client meets here, and the link (./cli.mjs).
 * @param {Omit<Parameters<typeof momoHomeFor>[0], 'hostId'> & Omit<Parameters<typeof homeGateFor>[0], 'report'> & { pairing: any, relayLinks: any, report: (m: string) => void }} deps
 * @param {{ quirks?: (id: string) => any, ready?: (momo: any) => unknown }} overrides what a test entry gives the home; `ready` runs once it is served
 */
export function momoPartsFor(deps, { ready, ...overrides }) {
  const { paths, pairing, sessions, epochs, policy, audit, relayLinks, report, env } = deps;
  const momo = momoHomeFor({ ...deps, hostId: pairing.hostId() }, overrides);
  const homeGate = homeGateFor({ paths, pairing, sessions, epochs, policy, audit, report });
  return { momo, momoReady: ready, homeGate, ...wireHostLink({ env, pairing, relayLinks, momo, report }) };
}
