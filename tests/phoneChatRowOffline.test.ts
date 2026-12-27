// A chat row's spoken state says that its computer is asleep or offline once the person was told so, in the word the rest of the phone uses for the computer it is connected to (#5320: computer, not Mac); a chat on a Host says where it runs instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
const rowPath = '../mobile/src/components/ChatRow';
const linkPath = '../mobile/src/macLink';
const { ChatRow } = await import(rowPath);
const { MacLinkProvider } = await import(linkPath);

async function spoken(state: any, chat: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        MacLinkProvider,
        { state },
        createElement(ChatRow, { chat: { id: 'a', title: 'Write docs', state: 'idle', ...chat }, open: () => {} }),
      ),
    ),
  );
  await flush();
  const text = host.querySelector('button')!.getAttribute('aria-valuetext') ?? '';
  await act(async () => root.unmount());
  host.remove();
  return text;
}
const paired = { pairs: [{ pairId: 'p1', macId: 'm1', name: 'Studio' }], selectedPair: 'p1', user: { id: 'u' }, presence: {} };

const away = (kind: string) => ({ ...paired, phase: 'offline', calm: { line: null, chip: { kind }, announce: null } });

test('a chat on a computer that is away says the computer is offline; one on a computer that is there, or on a Host, does not', async () => {
  assert.match(await spoken(away('macOffline'), {}), /Your computer is offline/);
  assert.match(await spoken(away('asleep'), {}), /Your computer is asleep/);
  assert.doesNotMatch(await spoken({ ...paired, phase: 'online' }, {}), /offline/);
  const onHost = await spoken(away('macOffline'), { hostId: 'h1' });
  assert.match(onHost, /Runs on a host/);
  assert.doesNotMatch(onHost, /offline/);
});

test('a row claims nothing of the computer while the phone only tries it, or has no way to it itself', async () => {
  const first = { ...paired, phase: 'offline', reconnect: { pairId: 'p1', attempt: 0, nextAt: null } };
  assert.doesNotMatch(await spoken(first, {}), /Your computer/);
  const cut = { ...paired, phase: 'offline', calm: { line: { kind: 'reconnecting', text: 'Reconnecting…' }, chip: null, announce: null } };
  assert.doesNotMatch(await spoken(cut, {}), /Your computer/);
});
