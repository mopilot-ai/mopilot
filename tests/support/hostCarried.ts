// A Host version as the app sends one to a machine over its session: an archive big enough for several chunks, with its release signed by the tests' stand-in key.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { writeHostCore } from './hostCoreFixture.ts';
import { releaseOf } from './hostReleaseKit.ts';

/** Builds it in the empty folder `dir`. */
export function carriedIn(dir: string, version = '7.0.0') {
  fs.mkdirSync(path.join(dir, 'pkg/src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pkg/src/cli.mjs'), 'export async function main() { return 0; }\n');
  fs.writeFileSync(path.join(dir, 'pkg/filler'), randomBytes(500 * 1024));
  writeHostCore(path.join(dir, 'pkg'));
  spawnSync('tar', ['-czf', path.join(dir, 'host.tgz'), '-C', path.join(dir, 'pkg'), '.']);
  const bytes = fs.readFileSync(path.join(dir, 'host.tgz'));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const released = releaseOf({ version, sha256, size: bytes.length });
  return { file: path.join(dir, 'host.tgz'), sha256, version, bytes, release: released.release, signature: released.signature };
}
