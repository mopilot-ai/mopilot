// The v2 chat screen's composer floats as a pill over the list instead of docking in its own row (plan R6/D13, the seams #6152 left unwired): the list keeps room under its last row for the pill, and the fade/arrow above it move with the pill's own height. Classic keeps its docked row untouched.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { fakeDraft } from './support/phone/drafts';
import { style } from './support/phone/markdown-kit';
import { StyleSheet } from './support/phone/native';

const base = '../mobile/src';
const { bindChatFlag } = await import(`${base}/ui/chatFlag`);
const { Thread } = await import(`${base}/screens/Thread`);
const { pillInset, PILL_GAP } = await import(`${base}/ui/composer/pill`);
const { FADE_BANDS, FADE_BAND_HEIGHT } = await import(`${base}/components/FollowOverlays`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  bindChatFlag(() => false);
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

async function open(
  follow: () => unknown = () => ({ rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [] }),
) {
  const rig = scripted((m) => (m === 'chat.follow' ? follow() : undefined));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Thread, { runtime: rig.runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  await flush();
  return host;
}

/** The content container's own style, as the ScrollView was asked to draw it (RN arrays, flattened as the app flattens them). */
const scrollPadding = () => StyleSheet.flatten((globalThis as any).__scrollEvents.contentContainerStyle).paddingBottom;
/** The pill's own measuring box, inside the composer's own testID: a View with onLayout and no testID of its own (the composer's outer frame has one). */
const pillBox = (host: HTMLElement) => {
  const composer = host.querySelector('[testid="composer-v2"]');
  return composer ? ([...composer.querySelectorAll('div:not([testid])')].find((d: any) => d.__onLayout) as any) : undefined;
};
/** The fade band just above wherever the composer begins: the one absolutely-positioned View of the fade's own height. */
const fadeBand = (host: HTMLElement) =>
  [...host.querySelectorAll('div[data-style]')].find((d) => {
    const s = style(d);
    return s.position === 'absolute' && s.height === FADE_BANDS * FADE_BAND_HEIGHT;
  });

test('classic keeps the docked composer: no inset on the list, the fade sits at the true bottom, and the pill never mounts', async () => {
  const host = await open();
  assert.equal(scrollPadding(), 16, 'no pill, no extra room under the last row');
  assert.equal(style(fadeBand(host)).bottom, 0, 'the fade still meets the docked composer at the container’s own edge');
  assert.equal(pillBox(host), undefined, 'classic draws the old box, which measures nothing for a pill');
});

test('v2 floats the composer: the list and the fade leave room for the pill at rest, and grow with its measured height', async () => {
  bindChatFlag(() => true);
  const host = await open();
  assert.equal(scrollPadding(), 16 + pillInset(0), 'at rest (no height reported yet) the pill still takes its gap');
  assert.equal(style(fadeBand(host)).bottom, pillInset(0));
  const box = pillBox(host);
  assert.ok(box, 'v2 draws the pill, which measures its own height');
  await act(async () => box.__onLayout({ nativeEvent: { layout: { height: 112 } } }));
  assert.equal(scrollPadding(), 16 + pillInset(112));
  assert.equal(style(fadeBand(host)).bottom, pillInset(112));
  await act(async () => box.__onLayout({ nativeEvent: { layout: { height: 76 } } }));
  assert.equal(scrollPadding(), 16 + pillInset(76), 'a shorter pill (a line removed) gives the room back');
  assert.equal(style(fadeBand(host)).bottom, pillInset(76));
});

test('pillInset keeps its own gap when nothing has been measured yet', () => {
  assert.equal(pillInset(0), PILL_GAP);
});

test('a chat the computer no longer has draws no pill, and takes no lift for one that is not there', async () => {
  bindChatFlag(() => true);
  const host = await open(() => {
    throw new Error('no such chat');
  });
  assert.equal(pillBox(host), undefined, 'gone from the start: the floating composer never mounts to measure anything');
  assert.equal(scrollPadding(), 16, 'nothing to float over, so the list keeps no room for a pill');
  assert.equal(style(fadeBand(host)).bottom, 0, 'and the fade sits at the true bottom, not lifted for a composer that is not there');
});
