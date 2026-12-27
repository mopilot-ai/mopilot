// The development switch between JS-drawn replies and replies drawn by the native markdown view: off at launch, one flip redraws every subscriber once, and the measurement names the renderer.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { nativeReply, replyRenderer, setNativeReply } from '../mobile/src/presentation/nativeReply.ts';

describe('native reply switch', () => {
  afterEach(() => setNativeReply(false));

  it('is off at launch and names the renderer a measurement was taken on', () => {
    assert.equal(nativeReply(), false);
    assert.equal(replyRenderer(), 'today');
    setNativeReply(true);
    assert.equal(nativeReply(), true);
    assert.equal(replyRenderer(), 'native');
  });

  it('flipping to the value it already has changes nothing', () => {
    setNativeReply(false);
    assert.equal(nativeReply(), false);
    setNativeReply(true);
    setNativeReply(true);
    assert.equal(nativeReply(), true);
  });
});
