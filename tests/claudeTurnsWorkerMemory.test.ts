// The Claude turns worker's own memory limit (electron/platform/claudeTurnsWorker.cjs): a chat too large for it ends the thread, not the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';

const { createTurnsWorker, MAX_LOST, HEAP_MB } = createRequire(import.meta.url)('../electron/platform/claudeTurnsWorker.cjs');

test('a worker that runs out of memory fails its requests for good: main would run out as well, and the next read gets a new worker', async () => {
  const made: any[] = [];
  // a real thread with a small limit: it ends alone, and this process goes on
  const client = createTurnsWorker({
    makeWorker: (_file: string, options: any) => {
      made.push(options.resourceLimits);
      return new Worker(
        "require('node:worker_threads').parentPort.on('message', () => { const keep = []; for (;;) keep.push(new Array(1e4).fill({})); });",
        {
          eval: true,
          resourceLimits: { maxOldGenerationSizeMb: 16 },
        },
      );
    },
  });
  for (let i = 0; i <= MAX_LOST; i++)
    await assert.rejects(client.read({}), (e: any) => !e.workerDown && /too large to read/.test(e.message), `read ${i}`);
  assert.deepEqual(made, Array(MAX_LOST + 1).fill({ maxOldGenerationSizeMb: HEAP_MB }), 'the worker is never given up on for it');
  // a second report of the same end changes nothing for the worker that took its place
  const fakes: any[] = [];
  const stand = createTurnsWorker({
    makeWorker: () => {
      const w: any = Object.assign(new EventEmitter(), { unref: () => {}, postMessage: () => {} });
      fakes.push(w);
      return w;
    },
  });
  const outOfMemory = Object.assign(new Error('out of memory'), { code: 'ERR_WORKER_OUT_OF_MEMORY' });
  const first = stand.read({});
  fakes[0].emit('error', outOfMemory);
  await assert.rejects(first, /too large to read/);
  const second = stand.read({});
  fakes[0].emit('error', outOfMemory);
  fakes[1].emit('message', { id: 2, ok: true, page: 'read' });
  assert.equal(await second, 'read');
});

test('chats read beside the one that was too large are read again, one after another, and only that one fails', async () => {
  const workers: { asked: any[]; w: any }[] = [];
  // a thread that holds what it is asked until told to go on, and ends on the chat called huge
  const client = createTurnsWorker({
    makeWorker: () => {
      const asked: any[] = [];
      const w: any = Object.assign(new EventEmitter(), { unref: () => {}, postMessage: (m: any) => void asked.push(m) });
      workers.push({ asked, w });
      return w;
    },
  });
  const go = async () => {
    const { asked, w } = workers.at(-1)!;
    const taken = asked.splice(0);
    if (taken.some((m) => m.req === 'huge')) w.emit('error', Object.assign(new Error('memory'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }));
    else for (const m of taken) w.emit('message', { id: m.id, ok: true, page: `page of ${m.req}` });
    await new Promise((resolve) => setImmediate(resolve));
    return taken.map((m) => m.req);
  };
  const reads = Promise.allSettled(['small', 'huge', 'other'].map((req) => client.read(req)));
  assert.deepEqual(await go(), ['small', 'huge', 'other']);
  // one asked for meanwhile waits until each of them has had a thread to itself
  const late = client.read('late');
  assert.deepEqual([await go(), await go(), await go()], [['small'], ['huge'], ['other']]);
  const [small, huge, other] = (await reads) as any[];
  assert.deepEqual(await go(), ['late']);
  assert.equal(await late, 'page of late');
  assert.deepEqual([small.value, other.value], ['page of small', 'page of other']);
  assert.match(huge.reason.message, /This chat is too large to read/);
  assert.equal(workers.length, 3, 'the first thread, the one after it, and the one after the huge chat');
});
