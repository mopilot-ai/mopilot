// Every dial that passes the Host's never-expiring `mh1.` credential to the relay client sets `fixedCredential`, so the client does not renew it (the relay would have no use for an `auth`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('every RelayClient built with an mh1 credential sets fixedCredential', () => {
  const files = execFileSync('git', ['ls-files', 'host/src', 'electron'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(mjs|cjs)$/.test(f) && readFileSync(f, 'utf8').includes('new RelayClient('));
  assert.ok(files.length >= 4, 'the dialling files were found');
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/new RelayClient\(\{([\s\S]*?)\n\s*\}\);/g)) {
      if (/getToken:[^\n]*mh1\./.test(m[1])) assert.match(m[1], /fixedCredential: true/, `${f} dials with a fixed credential`);
    }
  }
});
