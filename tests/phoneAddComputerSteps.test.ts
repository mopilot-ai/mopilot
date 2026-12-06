// Add a computer's steps page: the Mac steps name the account and their button opens the camera; the Host tab, only with Host access, waits for the Mac to push a machine it did not list at the tap, the first Host included, and only while the Mac is connected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { deferred } from './support/async-scenarios.ts';

// by a path in a variable, so the node typecheck does not take in the app's DOM types
const stepsPath = '../mobile/src/components/AddComputerSteps';
const linkPath = '../mobile/src/macLink';
const { AddComputerSteps } = await import(stepsPath);
const { MacLinkProvider } = await import(linkPath);

const local = { id: 'local', name: 'Studio Mac', status: 'online', line: 'This Mac', tone: 'ok', agents: [] };
const box = (id: string, name: string) => ({ id, name, status: 'online', line: 'Online', tone: 'ok', agents: [] });
const ONLINE = {
  phase: 'online',
  generation: 1,
  selectedPair: 'p',
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  presence: {},
  user: { id: 'u', email: 'du@example.com' },
};

function mount(props: Record<string, unknown>, list: unknown[] = [local], state: any = ONLINE) {
  const listeners = new Set<(m: any) => void>();
  const runtime: any = {
    request: async (method: string) => (method === 'machine.hello' ? { capabilities: { machines: true } } : { machines: list }),
    onEvent: (f: (m: any) => void) => (listeners.add(f), () => listeners.delete(f)),
  };
  const calls = { look: 0, done: 0 };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (s: any) =>
    act(async () =>
      root.render(
        createElement(
          MacLinkProvider,
          { state: s, runtime },
          createElement(AddComputerSteps, {
            host: false,
            lookForMac: () => calls.look++,
            done: () => calls.done++,
            ...props,
          }),
        ),
      ),
    );
  const push = (machines: unknown[]) => act(async () => listeners.forEach((f) => f({ ev: 'machines.changed', machines })));
  const button = (name: string) => host.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement | null;
  const unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return { host, render, push, button, calls, unmount, state };
}

test('the Mac steps name the account, no Host tab without Host access, and the button opens the camera', async () => {
  const v = mount({ account: 'du@example.com' });
  await v.render(ONLINE);
  await flush();
  assert.match(v.host.textContent!, /Add a computer/);
  assert.match(v.host.textContent!, /Do this at the computer you want to add\./);
  assert.match(v.host.textContent!, /1Open MoPilot on your Mac, signed in as du@example\.com\./);
  assert.match(v.host.textContent!, /3Scan the code it shows\./);
  assert.equal(v.host.querySelector('[role=tablist]'), null, 'no Mac | Host switch');
  await click('Look for my computer');
  assert.equal(v.calls.look, 1);
  await v.unmount();
  const anon = mount({});
  await anon.render(ONLINE);
  assert.match(anon.host.textContent!, /signed in with this account\./);
  await anon.unmount();
});

test('the Host tab waits for a pushed machine that was not there at the tap, then says it is ready', async () => {
  const v = mount({ host: true }, [local, box('h1', 'Old box')]);
  await v.render(ONLINE);
  await flush();
  assert.ok(v.button('Mac'));
  const steps = v.host.querySelector('[data-entering="FadeIn"]')!;
  await click('Host, a machine your Mac runs chats on');
  assert.match(v.host.textContent!, /Click Add a machine, and follow the steps there\./);
  assert.notEqual(
    v.host.querySelector('[data-skip-entering="true"] [data-entering="FadeIn"]'),
    steps,
    'the other tab’s steps are a new view that fades in',
  );
  await click('Look for my machine');
  assert.equal(v.button('Look for my machine')?.disabled, true, 'one wait at a time');
  assert.match(v.host.textContent!, /Waiting for you to allow it on your Mac…/);
  await v.push([local, box('h1', 'Old box')]);
  assert.match(v.host.textContent!, /Waiting for you/, 'a machine it already listed is not the new one');
  await v.push([local, box('h1', 'Old box'), box('h2', 'Build box')]);
  assert.match(v.host.textContent!, /Build box is ready\./);
  await click('Done');
  assert.equal(v.calls.done, 1);
  await click('Mac');
  assert.doesNotMatch(v.host.textContent!, /is ready|Waiting for you/, 'the Mac tab has its own steps only');
  assert.ok(v.button('Look for my computer'));
  await v.unmount();
});

test("the first Host is found too: a Mac that lists only itself counts as none, and the wait can't start while it is away", async () => {
  const v = mount({ host: true }, [local]);
  await v.render({ ...ONLINE, phase: 'offline' });
  await flush();
  await click('Host, a machine your Mac runs chats on');
  assert.equal(v.button('Look for my machine')?.disabled, true, 'away from the Mac, a reconnect would make old machines read as new');
  await v.render(ONLINE);
  await flush();
  assert.equal(v.button('Look for my machine')?.disabled, false);
  await click('Look for my machine');
  await v.push([local, box('h1', 'First box')]);
  assert.match(v.host.textContent!, /First box is ready\./);
  await v.unmount();
});

test('direct Host setup needs no Mac, reports failed creation and replies, and retries without losing the code', async () => {
  const failures = { begin: true, accept: true };
  const replies: string[] = [];
  const direct = {
    phones: {
      async beginStandalonePair() {
        if (failures.begin) throw new Error('offline');
        return {
          code: 'phone-code',
          async accept(reply: string) {
            replies.push(reply);
            if (failures.accept) throw new Error('bad reply');
          },
        };
      },
    },
  };
  const v = mount({ host: true, direct }, []);
  const clipboard = globalThis as any;
  try {
    await v.render({ ...ONLINE, phase: 'offline', selectedPair: null, pairs: [] });
    await click('Host, connect directly');
    assert.match(v.host.textContent!, /mopilot-host enroll-phone/);
    assert.equal(v.button('Look for my machine'), null);
    await click('Make a pairing code');
    assert.match(v.host.textContent!, /Could not prepare a direct link/);
    failures.begin = false;
    await click('Make a pairing code');
    assert.equal(v.button('Connect directly')?.disabled, true);
    clipboard.__clipboardFails = true;
    await click('Copy one-time code');
    assert.match(v.host.textContent!, /Could not copy the pairing code/);
    clipboard.__clipboardFails = false;
    await click('Copy one-time code');
    assert.equal(clipboard.__clipboard, 'phone-code');
    assert.doesNotMatch(v.host.textContent!, /Could not copy the pairing code/);
    await inputText('Paste Host reply', '  host-reply  ');
    await click('Connect directly');
    assert.match(v.host.textContent!, /Could not connect/);
    assert.equal(v.calls.done, 0);
    failures.accept = false;
    await click('Connect directly');
    assert.deepEqual(replies, ['host-reply', 'host-reply']);
    assert.equal(v.calls.done, 1);
  } finally {
    clipboard.__clipboardFails = false;
    await v.unmount();
  }
});

test('a replacement direct transport retires the old pairing even if its accepted reply finishes later', async () => {
  const accepted = deferred<void>();
  const old = { code: 'old-code', accept: () => accepted.promise };
  let oldSignal: AbortSignal | undefined;
  let done = 0;
  const oldDirect = {
    phones: {
      async beginStandalonePair(signal: AbortSignal) {
        oldSignal = signal;
        return old;
      },
    },
  };
  const newDirect = { phones: { beginStandalonePair: async () => ({ code: 'new-code', accept: async () => undefined }) } };
  const props = { host: true, direct: oldDirect as unknown, done: () => done++ };
  const v = mount(props);
  try {
    await v.render(ONLINE);
    await click('Host, connect directly');
    await click('Make a pairing code');
    await inputText('Paste Host reply', 'old-reply');
    await click('Connect directly');
    assert.equal(v.button('Make a new code')?.disabled, true);
    props.direct = newDirect;
    await v.render(ONLINE);
    assert.equal(oldSignal?.aborted, true);
    await click('Make a pairing code');
    await act(async () => accepted.resolve());
    assert.equal(done, 0);
    assert.equal((v.host.querySelector('input[placeholder="Paste Host reply"]') as HTMLInputElement).value, '');
    await inputText('Paste Host reply', 'new-reply');
    await click('Connect directly');
    assert.equal(done, 1);
    await click('Make a new code');
    assert.equal((v.host.querySelector('input[placeholder="Paste Host reply"]') as HTMLInputElement).value, '');
  } finally {
    await v.unmount();
  }
});

test('a retired code-generation failure cannot clear a replacement attempt or show an obsolete error', async () => {
  type Attempt = { code: string; accept: () => Promise<void> };
  const old = deferred<Attempt>();
  const replacement = deferred<Attempt>();
  let signal: AbortSignal | undefined;
  const props = {
    host: true,
    direct: {
      phones: {
        beginStandalonePair: (sent: AbortSignal) => {
          signal = sent;
          return old.promise;
        },
      },
    },
  };
  const v = mount(props);
  try {
    await v.render(ONLINE);
    await click('Host, connect directly');
    await click('Make a pairing code');
    props.direct = { phones: { beginStandalonePair: () => replacement.promise } };
    await v.render(ONLINE);
    assert.equal(signal?.aborted, true);
    await click('Make a pairing code');
    await act(async () => old.reject(new Error('old connection closed')));
    assert.equal(v.button('Make a pairing code')?.disabled, true, 'the replacement is still busy');
    assert.doesNotMatch(v.host.textContent!, /Could not prepare a direct link/);
    await act(async () => replacement.resolve({ code: 'new-code', accept: async () => undefined }));
    assert.ok(v.button('Copy one-time code'));
    assert.equal(v.button('Make a new code')?.disabled, false);
  } finally {
    await v.unmount();
  }
});

test('rapid pairing taps neither create two codes nor submit the reply twice', async () => {
  const code = deferred<{ code: string; accept: (reply: string) => Promise<void> }>();
  const accepted = deferred<void>();
  const replies: string[] = [];
  let begins = 0;
  const v = mount({
    host: true,
    direct: {
      phones: {
        beginStandalonePair() {
          begins++;
          return code.promise;
        },
      },
    },
  });
  const twice = (name: string) =>
    act(async () => {
      const element = v.button(name)!;
      element.click();
      element.click();
    });
  try {
    await v.render(ONLINE);
    await click('Host, connect directly');
    // Leaving these instructions without starting a code cannot cancel work or affect the Mac option.
    await click('Mac');
    assert.equal(begins, 0);
    await click('Host, connect directly');
    await twice('Make a pairing code');
    assert.equal(begins, 1);
    await act(async () =>
      code.resolve({
        code: 'direct-code',
        accept(reply) {
          replies.push(reply);
          return accepted.promise;
        },
      }),
    );
    await inputText('Paste Host reply', 'host-reply');
    await twice('Connect directly');
    assert.deepEqual(replies, ['host-reply']);
    await act(async () => accepted.resolve());
    assert.equal(v.calls.done, 1);
  } finally {
    await v.unmount();
  }
});
