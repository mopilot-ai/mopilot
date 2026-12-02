// A relay to run off the deploy (the relay's unit tests through tests/support/relayKit.ts, and the Host acceptance run's test relay): its own schema (relay/src/schema.mjs) on an in-process Postgres (PGlite), and ES256 account keys that sign tokens the way web/lib/desktop.ts does. Not part of the relay image: PGlite is a dev dependency of the repository only.
import { exportSPKI, generateKeyPair, SignJWT } from 'jose';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../relay/src/schema.mjs';

/** The issuer the relay takes account tokens from (relay/src/config.mjs's default). */
export const ISSUER = 'https://code.mopilot.ai';

/** Account keys and their signer. */
export async function makeKeys() {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const publicPem = await exportSPKI(publicKey);
  /**
   * An account token of `userId` for one of its devices.
   * @param {string} userId @param {string} deviceId
   * @param {{ kind?: 'phone' | 'desktop', aud?: string, iss?: string, ttlS?: number, claims?: object }} [o]
   */
  const sign = (userId, deviceId, o = {}) =>
    new SignJWT({ did: deviceId, ...o.claims, ...(o.kind === 'phone' && { dk: 'phone' }) })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuer(o.iss ?? ISSUER)
      .setAudience(o.aud ?? 'relay')
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + (o.ttlS ?? 900))
      .sign(privateKey);
  return { privateKey, publicKey, publicPem, sign };
}

/** The relay's tables a test empties between cases. */
const TABLES = [
  'relay_pairs',
  'relay_mailbox',
  'relay_drops',
  'relay_push_tokens',
  'relay_activity_tokens',
  'relay_revoked_devices',
  'relay_disabled_accounts',
  'relay_hosts',
  'relay_home_links',
];

/** An in-process Postgres with the relay's schema, and a reset that empties its tables. */
export async function makeDb() {
  /** @type {any} */
  const db = new PGlite();
  await migrate(db);
  return { db, reset: () => db.exec(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`) };
}
