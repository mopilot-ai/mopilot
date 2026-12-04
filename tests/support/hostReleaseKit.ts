// A stand-in for MoPilot's Host release key in tests (shared/host/releaseManifest.mjs): a throwaway pair made per run, and releases signed with it for an archive.
import { sign } from 'node:crypto';
import { releaseBytes } from '../../shared/host/releaseManifest.mjs';
import { coreBuildHere } from '../../shared/host/coreBuild.mjs';
import { pemPair } from './hostUpdateKit.ts';

const pair = pemPair();
/** Marked as a test key: a production build that were handed it would ignore it. */
export const RELEASE = { ...pair, key: { pem: pair.pub, test: true } };

let seq = Date.now();

/** The manifest and signature of a release holding `archive` for `build` (this machine's unless named). */
export function releaseOf(
  archive: { version: string; sha256: string; size: number },
  o: { key?: string; build?: string; seq?: number; notAfter?: number; now?: number; buildId?: string; file?: string } = {},
) {
  const bytes = releaseBytes({
    version: archive.version,
    buildId: o.buildId ?? '',
    seq: o.seq ?? ++seq,
    notAfter: o.notAfter ?? (o.now ?? Date.now()) + 24 * 60 * 60 * 1000,
    builds: { [o.build ?? coreBuildHere()]: { file: o.file ?? 'host.tgz', sha256: archive.sha256, size: archive.size } },
  });
  return { release: bytes.toString('utf8'), signature: sign(null, bytes, o.key ?? RELEASE.priv).toString('base64'), bytes };
}
