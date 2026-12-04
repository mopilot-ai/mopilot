// `checkRelease` (shared/host/releaseManifest.mjs): the one judge of a published Host release, which the app, the Host and install.sh run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { generateKeyPairSync, sign } from 'node:crypto';
import { checkRelease, MAX_RELEASE_VALIDITY_MS, RELEASE_FORMAT, releaseBytes } from '../shared/host/releaseManifest.mjs';
import { coreBuildHere } from '../shared/host/coreBuild.mjs';
import { RELEASE, releaseOf } from './support/hostReleaseKit.ts';
import { pemPair } from './support/hostUpdateKit.ts';

const NOW = Date.now();
const check = (bytes: Buffer, signature: string, over: Record<string, unknown> = {}) =>
  checkRelease(crypto, bytes, signature, {
    keys: [RELEASE.pub],
    now: NOW,
    build: coreBuildHere(),
    maxValidity: MAX_RELEASE_VALIDITY_MS,
    format: RELEASE_FORMAT,
    ...over,
  });
const signed = (body: string | Buffer, key = RELEASE.priv) =>
  [Buffer.from(body), sign(null, Buffer.from(body), key).toString('base64')] as const;
const archive = { version: '1.2.3', sha256: 'a'.repeat(64), size: 10 };

test('a release is taken only signed, whole, current, not older and for this build', () => {
  const good = releaseOf(archive, { now: NOW, seq: 50, buildId: 'abc' });
  assert.deepEqual(check(good.bytes, `${good.signature}\n`), {
    ok: true,
    version: '1.2.3',
    buildId: 'abc',
    seq: 50,
    file: 'host.tgz',
    sha256: archive.sha256,
    size: 10,
  });
  assert.equal(check(good.bytes, good.signature, { floor: 50 }).ok, true);
  const refused = (r: ReturnType<typeof check>, message: RegExp) => {
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, message);
  };
  const tampered = Buffer.from(good.bytes.toString().replace('1.2.3', '9.9.9'));
  refused(check(tampered, good.signature), /not signed/);
  refused(check(good.bytes, 'AAAA'), /not signed/);
  refused(check(good.bytes, good.signature, { keys: [] }), /not signed/);
  refused(check(good.bytes, good.signature, { keys: [pemPair().pub] }), /not signed/);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
  refused(check(good.bytes, good.signature, { keys: ['not a key', rsa] }), /not signed/);
  refused(check(good.bytes, good.signature, { now: NOW + MAX_RELEASE_VALIDITY_MS }), /expired/);
  refused(check(good.bytes, good.signature, { maxValidity: 1000 }), /too long/);
  refused(check(good.bytes, good.signature, { floor: 51 }), /older/);
  refused(check(good.bytes, good.signature, { build: 'plan9-mips' }), /no Host for plan9-mips/);
  refused(check(good.bytes, good.signature, { build: 'toString' }), /no Host for/);
  for (const body of [
    'not json',
    'null',
    '{"format":"other"}',
    JSON.stringify({ format: RELEASE_FORMAT, version: 1, seq: 1, notAfter: 1 }),
  ])
    refused(check(...signed(body)), /not one MoPilot reads/);
  refused(
    check(...signed(releaseBytes({ version: '1', buildId: '', seq: 1, notAfter: NOW + 1, builds: undefined as never }))),
    /no Host for/,
  );
  for (const bad of [{ file: '../x.tgz' }, { file: 'x.zip' }, { sha256: 'short' }, { size: 1.5 }]) {
    const body = releaseBytes({
      version: '1',
      buildId: '',
      seq: 1,
      notAfter: NOW + 1000,
      builds: { [coreBuildHere()]: { file: 'x.tgz', sha256: archive.sha256, size: 1, ...bad } },
    });
    refused(check(...signed(body)), /not one MoPilot reads/);
  }
  const unnamed = check(
    ...signed(
      JSON.stringify({
        format: RELEASE_FORMAT,
        version: '1',
        seq: 1,
        notAfter: NOW + 1000,
        builds: { [coreBuildHere()]: { file: 'x.tgz', sha256: archive.sha256, size: 1 } },
      }),
    ),
  );
  assert.equal((unnamed as { buildId: string }).buildId, '');
});
