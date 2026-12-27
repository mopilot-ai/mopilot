// Read aloud and the Codex voice chat: while the voice chat's microphone is on, nothing is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

const { useVoice } = await import('../src/session/voice.ts');
const { startReading } = await import('../src/session/readAloud.ts');
const { useStore } = await import('../src/store/core.ts');

test('nothing is read aloud while a voice chat is on', () => {
  const refused = () => {
    useStore.setState({ toasts: [] } as never);
    startReading('chat', 'item');
    return /microphone is off/.test(JSON.stringify(useStore.getState().toasts));
  };
  for (const phase of ['connecting', 'listening', 'speaking'] as const) useVoice.setState({ phase });
  assert.equal(refused(), true);
  useVoice.setState({ phase: 'error' });
  useVoice.setState({ phase: 'idle' });
  assert.equal(refused(), false);
});
