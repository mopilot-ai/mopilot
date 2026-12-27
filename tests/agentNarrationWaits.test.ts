// How a browser wait reads in the transcript (src/lib/agentNarration.ts): seconds for a plain wait, the text or the address for a wait for something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const narrationUrl = new URL('../src/lib/agentNarration.ts', import.meta.url).href;
// the renderer's bundler resolves extensionless imports; Node needs the file's own extension
registerHooks({
  resolve(s, c, next) {
    if (c.parentURL === narrationUrl && s === './toolOutput')
      return { shortCircuit: true, url: new URL('../src/lib/toolOutput.ts', import.meta.url).href };
    return next(s, c);
  },
});
const { controlStep } = await import(narrationUrl);

const step = (args: any) =>
  controlStep({
    type: 'mcpToolCall',
    server: 'sage',
    tool: 'browser_computer',
    arguments: args,
    status: 'completed',
    result: { content: [] },
  });

test('a wait for a text, a text to go away or an address is named by it, not by seconds', () => {
  assert.equal(step({ action: 'wait', until_text: 'Order placed', duration: 20 })?.done, 'Waited for “Order placed”');
  assert.equal(step({ action: 'wait', until_text: 'Order placed' })?.doing, 'Waiting for “Order placed”');
  assert.equal(step({ action: 'wait', until_text_gone: 'Loading' })?.done, 'Waited for “Loading” to go');
  assert.equal(step({ action: 'wait', until_text_gone: 'Loading' })?.doing, 'Waiting for “Loading” to go');
  assert.equal(step({ action: 'wait', until_url: '/done' })?.done, 'Waited for the page address');
  assert.equal(step({ action: 'wait', until_url: '/done' })?.doing, 'Waiting for the page address');
  // a plain wait is still seconds
  assert.equal(step({ action: 'wait', duration: 2 })?.done, 'Waited 2 seconds');
});
