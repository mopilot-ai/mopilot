// Codex's own composer prediction (thread/prediction/request) is preferred, and a Codex without it falls back to a thread sample.
import { createRequire } from 'node:module';
import { mock } from 'node:test';
import { test, assert, setup, settle, crash } from './support/codex-adapter/fixture.ts';

const require = createRequire(import.meta.url);

const { CodexPredictions, samplePromptSuggestion } = require('../electron/harness/codexPromptSuggestion.cjs');
const { RpcError } = require('../electron/harness/codexConnection.cjs');

const completed = (text: string | null) => ({ type: 'completed', text });

test("the adapter reads Codex's own prediction for the turn and never shows its notification to a window", async () => {
  const fixture = setup({
    'thread/prediction/request': (p) => {
      // another turn's and another thread's predictions are not this one's
      setImmediate(() => {
        fixture.server.notify('thread/prediction/updated', { threadId: p.threadId, sourceTurnId: 'older', result: completed('Old') });
        fixture.server.notify('thread/prediction/updated', { threadId: 'other', sourceTurnId: p.sourceTurnId, result: completed('No') });
        fixture.server.notify('thread/prediction/updated', { ...p, result: completed('Run the tests.') });
      });
      return {};
    },
  });
  const { a, server, events } = fixture;
  assert.equal(await a.promptSuggestion('t1', 'turn-1'), 'Run the tests.');
  const asked = server.sent.find((m: any) => m.method === 'thread/prediction/request');
  assert.deepEqual(asked.params, { threadId: 't1', sourceTurnId: 'turn-1' });
  assert.equal(server.methods().includes('thread/sample'), false);
  assert.equal(
    events.some((x: any) => x.e.kind === 'notification' && x.e.method === 'thread/prediction/updated'),
    false,
  );
  // a stray notification with nothing waiting is dropped
  server.notify('thread/prediction/updated', { threadId: 't1', sourceTurnId: 'turn-1', result: completed('Late') });
  await settle();
});

test('a Codex that does not know the method is sampled instead, and asked once per process', async () => {
  const { a, server } = setup({
    'thread/prediction/request': () => {
      throw new Error('unknown variant `thread/prediction/request`');
    },
    'thread/sample': (p) => ({ sourceTurnId: p.expectedTurnId, text: 'Add a test.' }),
  });
  assert.equal(await a.promptSuggestion('t1', 'turn-1'), 'Add a test.');
  assert.equal(await a.promptSuggestion('t1', 'turn-2'), 'Add a test.');
  const methods = server.methods();
  assert.equal(methods.filter((m: string) => m === 'thread/prediction/request').length, 1);
  assert.equal(methods.filter((m: string) => m === 'thread/sample').length, 2);
  assert.equal(a.predictions.unsupported, true);
});

test("the app-server's exit ends a prediction it was making and forgets that it had none", async () => {
  const { a, server } = setup({ 'thread/prediction/request': () => ({}) });
  const pending = a.promptSuggestion('t1', 'turn-1');
  await settle();
  assert.ok(server.methods().includes('thread/prediction/request'));
  a.predictions.unsupported = true;
  crash(server);
  assert.equal(await pending, null);
  assert.equal(a.predictions.unsupported, false);
});

test('a Codex that answers -32601 (not implemented yet) falls back; any other failure leaves no suggestion', async () => {
  const sent: string[] = [];
  const codex = {
    predictions: new CodexPredictions(),
    request: async (method: string) => {
      sent.push(method);
      if (method === 'thread/prediction/request') throw new RpcError(-32601, 'thread/prediction/request is not implemented yet');
      return { sourceTurnId: 't', text: 'Sampled' };
    },
  };
  assert.equal(await samplePromptSuggestion(codex, 'cx1', 't'), 'Sampled');
  assert.deepEqual(sent, ['thread/prediction/request', 'thread/sample']);
  assert.equal(codex.predictions.unsupported, true);

  for (const error of [new RpcError(-32600, 'thread not loaded'), new RpcError(-1, "Codex isn't connected"), new Error('boom')]) {
    const failing = {
      predictions: new CodexPredictions(),
      request: async (method: string) => {
        if (method === 'thread/sample') assert.fail('only an unknown method falls back to a sample');
        throw error;
      },
    };
    assert.equal(await samplePromptSuggestion(failing, 'cx1', 't'), null);
    assert.equal(failing.predictions.unsupported, false);
    assert.equal(failing.predictions.waiting.size, 0, 'the failed request stops waiting for its notification');
  }
});

test('a failed, empty or malformed prediction leaves no suggestion', async () => {
  for (const result of [{ type: 'failed' }, completed(null), { type: 'completed', text: 3 }]) {
    const predictions = new CodexPredictions();
    const codex = {
      predictions,
      request: async (_method: string, params: any) => {
        // an update that is not final (none yet, or a kind Codex may add) leaves the prediction waiting
        setImmediate(() => {
          predictions.updated({ ...params });
          predictions.updated({ ...params, result: { type: 'pending' } });
          predictions.updated({ ...params, result });
        });
        return {};
      },
    };
    assert.equal(await samplePromptSuggestion(codex, 'cx1', 't'), null);
  }
  const predictions = new CodexPredictions();
  predictions.updated(null);
  assert.equal(predictions.waiting.size, 0);
});

test('a prediction that never arrives gives up after its wait, and a newer wait for the turn replaces an older one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const predictions = new CodexPredictions();
    const codex = { predictions, request: async () => ({}) };
    const pending = samplePromptSuggestion(codex, 'cx1', 't');
    await settle();
    assert.equal(predictions.waiting.size, 1);
    mock.timers.tick(8000);
    assert.equal(await pending, null);
    assert.equal(predictions.waiting.size, 0);

    const first = predictions.wait('cx1', 't');
    const second = predictions.wait('cx1', 't');
    assert.equal(await first.result, null);
    first.cancel();
    assert.equal(predictions.waiting.size, 1, "the older wait's cancel does not end the newer one");
    predictions.updated({ threadId: 'cx1', sourceTurnId: 't', result: completed('Newer') });
    assert.deepEqual(await second.result, completed('Newer'));
  } finally {
    mock.timers.reset();
  }
});
