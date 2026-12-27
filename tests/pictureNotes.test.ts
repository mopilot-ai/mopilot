// Notes on a picture, the pure parts (src/lib/pictureNotes.ts, history.ts, composerPresence.ts) and the served picture's token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/dom.ts';
import { commit, redo, startHistory, undo } from '../src/lib/history.ts';
import { composerOpened, takesInput } from '../src/lib/composerPresence.ts';

const { MAX_BYTES, clock, drawnNote, markedPicture, noteList, placeNote, sizeNote } = await import('../src/lib/pictureNotes.ts');
const require = createRequire(import.meta.url);
const { createAssetHandler, PIXELS_TOKEN } = require('../electron/platform/assetProtocol.cjs');

test('undo and redo walk the changes, and one gesture is one step', () => {
  let h = startHistory(0);
  assert.equal(undo(h), h);
  assert.equal(redo(h), h);
  h = commit(h, 1);
  h = commit(h, 2, 'drag');
  h = commit(h, 3, 'drag');
  assert.equal(undo(h).present, 1);
  assert.equal(redo(undo(h)).present, 3);
  assert.equal(commit(undo(h), 9).future.length, 0);
});

test('two composers of one chat keep it open until both are gone', () => {
  const first = composerOpened('a');
  const second = composerOpened('a');
  first();
  assert.equal(takesInput('a'), true);
  second();
  assert.equal(takesInput('a'), false);
});

test('places stay on the picture, and the list names it', () => {
  const pin = drawnNote({ x: 1.4, y: -1 }, { x: 0, y: 0 }, false, 'p');
  assert.deepEqual([pin.x, pin.y, pin.w], [1, 0, undefined]);
  const box = drawnNote({ x: 0.8, y: 0.6 }, { x: 0.2, y: 2 }, true, 'b') as Required<ReturnType<typeof drawnNote>>;
  assert.deepEqual([box.x, box.y, box.w.toFixed(1), box.h.toFixed(1)], [0.2, 0.6, '0.6', '0.4']);
  assert.equal(placeNote(box, 1, 0).x.toFixed(1), '0.4');
  assert.equal(placeNote(pin, -1, 0.5).x, 0);
  assert.equal(sizeNote(box, 9, 0).h, 0.01);
  assert.equal(clock(65.9), '1:05');
  assert.equal(clock(3725), '1:02:05');
  const notes = [{ ...pin, text: ' here ' }, box];
  assert.equal(noteList('a.png', notes), 'Notes on a.png:\n1. Pin: here\n2. Box');
  assert.equal(noteList('a.mp4', [pin], 7).split('\n')[0], 'Notes on a.mp4 at 0:07:');
});

/** A canvas that records what was drawn and answers a PNG whose size follows its area. */
function canvases(perPixel: number) {
  const made: { width: number; height: number; calls: string[] }[] = [];
  const make = () => {
    const c = { width: 0, height: 0, calls: [] as string[] };
    made.push(c);
    const ctx = new Proxy(
      {},
      {
        get:
          (_t, k: string) =>
          (...a: unknown[]) =>
            void c.calls.push(`${k} ${a.join(' ')}`),
        set: () => true,
      },
    );
    return Object.assign(c, {
      getContext: () => ctx,
      toDataURL: () => ({ length: Math.round(c.width * c.height * perPixel) }) as unknown as string,
    }) as unknown as HTMLCanvasElement;
  };
  return { made, make };
}

test('the marked picture keeps its own size, or is scaled down to what can be attached', () => {
  const notes = [
    { id: 'p', x: 0, y: 1, text: '' },
    { id: 'b', x: 0.1, y: 0.1, w: 0.5, h: 0.5, text: '' },
  ];
  const small = canvases(1);
  markedPicture({ naturalWidth: 400, naturalHeight: 300 } as any, notes, small.make);
  assert.deepEqual([small.made[0].width, small.made[0].height], [400, 300]);
  // the pin on the corner is drawn whole, and both are numbered
  assert.ok(small.made[0].calls.includes('fillText 1 14 286'));
  assert.ok(small.made[0].calls.some((c) => c.startsWith('strokeRect 40 30 200 150')));
  const none = canvases(1);
  markedPicture({ naturalWidth: 0, naturalHeight: 0 } as any, [], none.make);
  assert.equal(none.made[0].width, 1024);
  const wide = canvases(0.001);
  markedPicture({ naturalWidth: 16000, naturalHeight: 4000 } as any, [], wide.make);
  assert.deepEqual([wide.made[0].width, wide.made[0].height], [8000, 2000]);
  const heavy = canvases(4);
  markedPicture({ naturalWidth: 6000, naturalHeight: 6000 } as any, [], heavy.make);
  const last = heavy.made.at(-1)!;
  assert.ok(heavy.made.length > 1 && last.width * last.height * 4 * 0.75 <= MAX_BYTES);
  // never below a size that can still be read
  const huge = canvases(1000);
  markedPicture({ naturalWidth: 2000, naturalHeight: 2000 } as any, [], huge.make);
  assert.ok(huge.made.at(-1)!.width <= 1000);
});

test('a served picture is readable only with the token of the app', async () => {
  const net = { fetch: async () => new Response('x') };
  const get = (query: string) => createAssetHandler(net, false)({ url: `codex-asset:///tmp/a.png${query}`, headers: new Headers() });
  assert.equal((await get('')).headers.get('access-control-allow-origin'), null);
  assert.equal((await get('?pixels=guess')).headers.get('access-control-allow-origin'), null);
  assert.equal((await get(`?preview=1&pixels=${PIXELS_TOKEN}`)).headers.get('access-control-allow-origin'), '*');
});
