// What a person typed and has not sent outlives iOS ending the app (#6451): kept sealed on the phone while they type, off it the moment it is sent, put back once at start only where nothing changed since, and gone with the account or the computer.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { waitFor } from './support/waitFor';

const keptPath = '../mobile/src/presentation/keptDrafts';
const draftsPath = '../mobile/src/presentation/drafts';
const { createKeptDrafts, DRAFT_MAX_CHARS, KEPT_DRAFTS, WRITE_EVERY_MS } = await import(keptPath);
const { createDraftStore, draftKey } = await import(draftsPath);

afterEach(() => mock.timers.reset());

/** The phone's storage: it stays while the app is ended and started again. `writes` lists what was put on it, `hold` keeps a write open. */
function device() {
  const table = new Map<string, string>();
  const state = {
    table,
    writes: [] as string[],
    hold: null as Promise<void> | null,
    refuse: '' as string,
    locked: false,
    keys: 0,
    forgotten: 0,
  };
  const guard = (what: string) => {
    if (state.refuse.includes(what)) throw new Error(`${what} refused`);
  };
  const store = {
    rows: async () => (guard('rows'), [...table].map(([key, value]) => ({ key, value }))),
    write: async (key: string, value: string) => {
      await state.hold;
      guard('write');
      table.delete(key);
      table.set(key, value);
      state.writes.push(key);
    },
    remove: async (key: string) => (guard('remove'), void table.delete(key)),
    keys: async () => (guard('keys'), [...table.keys()]),
  };
  const crypto = {
    key: async () => {
      if (state.locked) throw new Error('the phone is locked');
      state.keys++;
      return new Uint8Array(32);
    },
    forget: async () => void state.forgotten++,
    randomBytes: (n: number) => new Uint8Array(n).fill(7),
    // sealed: turned round, and bound to the key it is stored under
    seal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array, aad: string) =>
      new Uint8Array([...new TextEncoder().encode(`${aad}|`), ...plain]).reverse(),
    open: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array, aad: string) => {
      const text = new TextDecoder().decode(new Uint8Array(box).reverse());
      return text.startsWith(`${aad}|`) ? new TextEncoder().encode(text.slice(aad.length + 1)) : null;
    },
  };
  /** The app starts: a store and a keeper of its own over the same storage. */
  const start = () => {
    const keeper = createKeptDrafts({ store, crypto });
    return { keeper, drafts: createDraftStore(Promise.resolve(keeper)) };
  };
  return { ...state, state, store, crypto, start };
}
const settle = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const A = draftKey('u', 'p1', 'c1');
const B = draftKey('u', 'p1', 'c2');
const C = draftKey('u', 'p2', 'c1');

test('A: words typed before iOS ended the app are in the composer after the next start, and its screen is told', async () => {
  const phone = device();
  const before = phone.start();
  await settle();
  before.drafts.of(A).typed('please also run the tests');
  await before.keeper.flush();
  assert.ok(!JSON.stringify([...phone.table.values()]).includes('please'), 'sealed, not plain');
  const after = phone.start();
  const told: string[] = [];
  after.drafts.of(A).subscribe(() => told.push(after.drafts.of(A).get()));
  assert.equal(after.drafts.of(A).get(), '', 'not read yet');
  await settle();
  assert.equal(after.drafts.of(A).get(), 'please also run the tests');
  assert.deepEqual(told, ['please also run the tests']);
  assert.equal(after.drafts.of(B).get(), '', 'another chat has none');
});

test('A: while a person types, a draft is written at most every half second, with its newest words', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts } = phone.start();
  await settle();
  for (const text of ['h', 'he', 'hel']) drafts.of(A).typed(text);
  await settle();
  assert.equal(phone.writes.length, 0, 'nothing per key');
  mock.timers.tick(WRITE_EVERY_MS - 1);
  drafts.of(A).typed('hello');
  await settle();
  assert.equal(phone.writes.length, 0);
  mock.timers.tick(1);
  await settle();
  assert.equal(phone.writes.length, 1, 'typing on does not put the write off');
  const next = phone.start();
  await settle();
  assert.equal(next.drafts.of(A).get(), 'hello');
});

test('A: a sent message does not come back as a draft, also when the app is ended right after the send; nor does the keyboard’s late report of it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts, keeper } = phone.start();
  await settle();
  drafts.of(A).typed('ni\u2006hao');
  await keeper.flush();
  assert.equal(phone.table.size, 1);
  drafts.of(A).clear('ni\u2006hao');
  await settle();
  assert.equal(phone.table.size, 0, 'off the phone at once, no pause');
  drafts.of(A).typed('nihao');
  mock.timers.tick(WRITE_EVERY_MS * 4);
  await settle();
  assert.equal(phone.table.size, 0);
  const next = phone.start();
  await settle();
  assert.equal(next.drafts.of(A).get(), '');
});

test('W: a send while an older text is being written: the write lands first and the draft is gone after it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts } = phone.start();
  await settle();
  let release = () => {};
  phone.state.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  drafts.of(A).typed('first');
  mock.timers.tick(WRITE_EVERY_MS);
  await settle();
  drafts.of(A).clear('first');
  drafts.of(B).typed('other');
  await settle();
  phone.state.hold = null;
  release();
  await settle();
  assert.deepEqual([...phone.table.keys()], [B]);
});

test('W: what is typed, set or sent before the phone has read its drafts back is not written over by them', async () => {
  const phone = device();
  const first = phone.start();
  await settle();
  for (const key of [A, B, C]) first.drafts.of(key).typed(`old ${key}`);
  await first.keeper.flush();
  const next = phone.start();
  next.drafts.of(A).typed('new words');
  next.drafts.of(B).set('sent');
  next.drafts.of(B).clear('sent');
  // asking for the keyboard is not typing
  next.drafts.of(C).focus!();
  await settle();
  assert.equal(next.drafts.of(A).get(), 'new words');
  assert.equal(next.drafts.of(B).get(), '');
  assert.equal(next.drafts.of(C).get(), `old ${C}`);
  await next.keeper.flush();
  const last = phone.start();
  await settle();
  assert.deepEqual([last.drafts.of(A).get(), last.drafts.of(B).get()], ['new words', '']);
});

test('W: a reply typed under a notification goes below what the draft holds, also below words the phone has not read back yet', async () => {
  const phone = device();
  const first = phone.start();
  await settle();
  first.drafts.of(A).typed('half a thought');
  await first.keeper.flush();
  const next = phone.start();
  next.drafts.add(A, 'yes, go ahead');
  next.drafts.add(B, 'only this');
  assert.equal(next.drafts.of(A).get(), 'yes, go ahead');
  await settle();
  assert.equal(next.drafts.of(A).get(), 'half a thought\nyes, go ahead');
  next.drafts.add(A, 'and once more');
  assert.equal(next.drafts.of(A).get(), 'half a thought\nyes, go ahead\nand once more');
  await next.keeper.flush();
  const last = phone.start();
  await settle();
  assert.deepEqual([last.drafts.of(A).get(), last.drafts.of(B).get()], ['half a thought\nyes, go ahead\nand once more', 'only this']);
});

test('W: such a reply sent before the phone was read is gone, the older words nobody saw are not; one added later is kept as any other', async () => {
  const phone = device();
  const first = phone.start();
  await settle();
  first.drafts.of(A).typed('half a thought');
  await first.keeper.flush();
  const next = phone.start();
  for (const key of [A, B]) {
    next.drafts.add(key, 'yes');
    next.drafts.of(key).clear('yes');
  }
  await settle();
  assert.deepEqual([next.drafts.of(A).get(), next.drafts.of(B).get()], ['half a thought', '']);
  next.drafts.add(C, 'added later');
  await next.keeper.flush();
  const last = phone.start();
  await settle();
  assert.deepEqual(
    [A, B, C].map((key) => last.drafts.of(key).get()),
    ['half a thought', '', 'added later'],
  );
});

test('W: a write refused while newer words are typed: the newer ones are kept, not put back to the older', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts, keeper } = phone.start();
  await settle();
  let release = () => {};
  phone.state.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  phone.state.refuse = 'write';
  drafts.of(A).typed('older');
  mock.timers.tick(WRITE_EVERY_MS);
  await settle();
  drafts.of(A).typed('newer');
  // the first write is refused, the phone takes the next one
  phone.store.keys = async () => ((phone.state.refuse = ''), [...phone.table.keys()]);
  const { write } = phone.store;
  phone.store.write = async (key: string, value: string) => {
    phone.store.write = write;
    await phone.state.hold;
    phone.state.refuse = '';
    phone.state.hold = null;
    return write(key, value);
  };
  release();
  await settle();
  await keeper.flush();
  await keeper.flush();
  const next = phone.start();
  await settle();
  assert.equal(next.drafts.of(A).get(), 'newer');
});

test('B: leaving the account takes every draft with it, here and on the phone, also one being written, and the key they were sealed with', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts } = phone.start();
  await settle();
  let release = () => {};
  phone.state.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const told: string[] = [];
  drafts.of(A).subscribe(() => told.push(drafts.of(A).get()));
  drafts.of(A).typed('private');
  mock.timers.tick(WRITE_EVERY_MS);
  await settle();
  drafts.of(B).typed('also private');
  const left = drafts.forget();
  await settle();
  phone.state.hold = null;
  release();
  await left;
  mock.timers.tick(WRITE_EVERY_MS * 4);
  await settle();
  assert.deepEqual([drafts.of(A).get(), drafts.of(B).get(), phone.table.size, phone.state.forgotten], ['', '', 0, 1]);
  assert.deepEqual(told, ['private', '']);
});

test('B: an account left while the phone is still opening or reading its drafts gets none of them back', async () => {
  const phone = device();
  const first = phone.start();
  await settle();
  first.drafts.of(A).typed('private');
  await first.keeper.flush();
  // still opening
  const keeper = createKeptDrafts({ store: phone.store, crypto: phone.crypto });
  let opened: (k: unknown) => void = () => {};
  const opening = createDraftStore(new Promise((resolve) => (opened = resolve)));
  await opening.forget();
  opened(keeper);
  await settle();
  assert.deepEqual([opening.of(A).get(), phone.table.size], ['', 0]);
  // still reading: the rows were read, the account goes, then they would be put in place
  await phone.store.write(A, 'x');
  const reading = createDraftStore(
    Promise.resolve({ load: async () => (await reading.forget(), new Map([[A, 'private']])), changed: () => {}, drop: async () => {} }),
  );
  await settle();
  assert.equal(reading.of(A).get(), '');
});

test('B: a removed computer takes only the drafts of its own chats', async () => {
  const phone = device();
  const { drafts, keeper } = phone.start();
  await settle();
  drafts.of(A).typed('one');
  drafts.of(C).typed('two');
  await keeper.flush();
  drafts.of(B).typed('not written yet');
  await drafts.forget((key: string) => (JSON.parse(key) as string[])[1] === 'p1');
  await keeper.flush();
  assert.deepEqual([...phone.table.keys()], [C]);
  assert.deepEqual([drafts.of(A).get(), drafts.of(B).get(), drafts.of(C).get()], ['', '', 'two']);
  assert.equal(phone.state.forgotten, 0, 'the key stays while a draft does');
  // the last one kept goes while another is typed: whichever comes first, the typed one can be read again
  drafts.of(B).typed('typed again');
  await Promise.all([drafts.forget((key: string) => key === C), keeper.flush()]);
  const next = phone.start();
  await settle();
  assert.deepEqual([next.drafts.of(B).get(), next.drafts.of(C).get()], ['typed again', '']);
});

test('B: at most sixty drafts, the ones written longest ago go first; an over-long one and one of blanks are not kept, nor what was kept of it before', async () => {
  const phone = device();
  const { drafts, keeper } = phone.start();
  await settle();
  for (let i = 0; i <= KEPT_DRAFTS; i++) drafts.of(draftKey('u', 'p', `c${i}`)).typed(`draft ${i}`);
  await keeper.flush();
  assert.equal(phone.table.size, KEPT_DRAFTS);
  assert.ok(!phone.table.has(draftKey('u', 'p', 'c0')) && phone.table.has(draftKey('u', 'p', `c${KEPT_DRAFTS}`)));
  const long = drafts.of(draftKey('u', 'p', 'c5'));
  long.typed('x'.repeat(DRAFT_MAX_CHARS + 1));
  drafts.of(draftKey('u', 'p', 'c6')).typed('   ');
  await keeper.flush();
  assert.ok(!phone.table.has(draftKey('u', 'p', 'c5')) && !phone.table.has(draftKey('u', 'p', 'c6')));
  assert.equal(long.get().length, DRAFT_MAX_CHARS + 1, 'it is still in the composer');
});

test('I: a row that does not open is dropped and never shown: damaged, not JSON, or moved here from another chat', async () => {
  const phone = device();
  const first = phone.start();
  await settle();
  first.drafts.of(A).typed('mine');
  await first.keeper.flush();
  phone.table.set(B, phone.table.get(A)!);
  phone.table.set(C, 'not json');
  const next = phone.start();
  await settle();
  assert.deepEqual([next.drafts.of(A).get(), next.drafts.of(B).get(), next.drafts.of(C).get()], ['mine', '', '']);
  assert.deepEqual([...phone.table.keys()], [A]);
});

test('I: a phone with no drafts is asked for no key, and a locked one drops nothing', async () => {
  const phone = device();
  phone.start();
  await settle();
  assert.equal(phone.state.keys, 0);
  const typed = phone.start();
  await settle();
  typed.drafts.of(A).typed('mine');
  await typed.keeper.flush();
  phone.state.locked = true;
  const { drafts, keeper } = phone.start();
  await assert.rejects(keeper.load(), /locked/);
  await settle();
  assert.equal(phone.table.size, 1, 'still there for the next start');
  // what is typed meanwhile stays in the composer, and goes to the phone when it takes it again
  drafts.of(B).typed('later');
  await keeper.flush();
  assert.equal(phone.table.size, 1);
  phone.state.locked = false;
  await keeper.flush();
  assert.deepEqual([...phone.table.keys()], [A, B]);
});

test('I: a write or a removal the phone refuses is tried again with the next change, and a newer text is not put back to the older one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const phone = device();
  const { drafts, keeper } = phone.start();
  await settle();
  phone.state.refuse = 'write remove';
  drafts.of(A).typed('first');
  mock.timers.tick(WRITE_EVERY_MS);
  await settle();
  drafts.of(A).typed('second');
  await keeper.flush();
  assert.equal(phone.table.size, 0);
  phone.state.refuse = '';
  drafts.of(B).typed('other');
  mock.timers.tick(WRITE_EVERY_MS);
  await settle();
  const next = phone.start();
  await settle();
  assert.deepEqual([next.drafts.of(A).get(), next.drafts.of(B).get()], ['second', 'other']);
});

test('I: with no storage at all the drafts live as long as the app, as before', async () => {
  for (const kept of [undefined, Promise.resolve(null), Promise.reject(new Error('the database would not open'))]) {
    const drafts = createDraftStore(kept);
    await settle();
    drafts.of(A).typed('still here');
    drafts.add(A, 'and this');
    assert.equal(drafts.of(A).get(), 'still here\nand this');
    await drafts.forget();
    assert.equal(drafts.of(A).get(), '');
  }
});

test('I: flushing with nothing to write is over at once', async () => {
  const { keeper } = device().start();
  await waitFor(async () => (await keeper.flush(), true));
});
