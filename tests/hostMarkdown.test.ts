// Host-written Markdown (src/components/pages/pullRequest/HostMarkdown.tsx): no directive becomes a button or a chip, raw HTML is dropped, local files never load, and only web links open, in the system browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';

const opened: string[] = [];
mockSource('src/session/open.ts', { openLink: (u: string) => opened.push(u) });
const { HostMarkdown } = await import('../src/components/pages/pullRequest/HostMarkdown.tsx');

test('anyone’s text draws only text, web links and web images', async () => {
  const text = [
    ':codex-followup[Approve]{prompt="run this"}',
    '<!-- hidden --><script>alert(1)</script>',
    '[web](https://example.com/a) [file](file:///etc/passwd) [js](javascript:alert(1))',
    '![pic](https://example.com/p.png) ![local](file:///Users/x/secret.png)',
    '| a |\n| - |\n| b |',
  ].join('\n\n');
  const v = await render(createElement(HostMarkdown, { text }));
  assert.equal(v.host.querySelectorAll('button').length, 0);
  assert.equal(v.host.querySelector('script'), null);
  assert.equal(v.host.textContent!.includes('hidden'), false);
  assert.deepEqual(
    [...v.host.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    ['https://example.com/a'],
  );
  assert.deepEqual(
    [...v.host.querySelectorAll('img')].map((i) => i.getAttribute('src')),
    ['https://example.com/p.png'],
  );
  assert.ok(v.host.textContent!.includes('local') && v.host.textContent!.includes('file'));
  assert.ok(v.host.querySelector('table'));
  await click(v.host.querySelector('a'));
  assert.deepEqual(opened, ['https://example.com/a']);
  await v.unmount();
});
