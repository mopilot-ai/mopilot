// Every service's send carries the vocabulary's words when there are any (src/components/ui/dictationSend.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { mockSource } from './support/stubs.ts';

const sent: unknown[][] = [];
installNativeStub({ speech: { transcribe: async (...a: unknown[]) => (sent.push(a), { text: 'ok' }) } });
mockSource('src/lib/dictation.ts', { recordingToWav: async () => new Uint8Array(1) });
const { sendClip } = await import('../src/components/ui/dictationSend.ts');

test('a clip goes to each service with the words, and without the argument when there are none', async () => {
  const base = { blob: new Blob(['a']), lang: 'en', owner: 'o', live: () => true, waitMs: 1000 };
  const progress = { asking() {}, trying() {} };
  for (const engine of ['chatgpt', 'credits'] as const) {
    await sendClip(engine, { ...base, progress, hints: ['MoPilot'] });
    assert.deepEqual(sent.at(-1)!.at(-1), ['MoPilot']);
    await sendClip(engine, { ...base, progress, hints: [] });
    assert.equal(sent.at(-1)!.length, 6);
  }
});
