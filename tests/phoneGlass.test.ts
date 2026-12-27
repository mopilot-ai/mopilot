// The glass material and the edge blur: real glass or the solid fallback, the 44 pt disc, group and badge, the 56 pt capsule, the fade's gradient and its touches (design gate G1, G5).
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

// the app's one reading of Reduce Transparency and Increase Contrast, set by each test
mock.module('../mobile/src/ui/ds/useSurface.ts', {
  namedExports: { useSurface: () => (globalThis as any).__phoneSurface ?? { solid: false, strong: false } },
});
const dsGlass = '../mobile/src/ui/ds/Glass';
const dsFade = '../mobile/src/ui/ds/Fade';
const compGlass = '../mobile/src/components/Glass';
const themePath = '../mobile/src/theme';
const { Glass, GlassButton, GlassGroup, hitSlopFor, withAlpha, solidEdge, GLASS_SIZE } = await import(dsGlass);
const { EdgeBlur, FadeGradient, fadeGradient, setNativeEdge, scrollTagOf, FADE_STEPS, FADE_PEAK } = await import(dsFade);
const { Capsule, CAPSULE_HEIGHT } = await import(compGlass);
const { light, dark } = await import(themePath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const g of ['__phoneSurface', '__phoneLiquidGlass', '__phoneDark', '__phoneOsVersion']) delete (globalThis as any)[g];
  setNativeEdge(null);
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  return host;
}
const style = (el: Element | null) => JSON.parse((el as HTMLElement).dataset.style ?? '{}');
const glyph = () => createElement('span', null, 'g');

test('on a device with the material a disc is one native glass view, 44 round, with its own fill, one hairline ring and no shadow', async () => {
  const host = await mount(createElement(Glass, { shape: 'disc' }, glyph()));
  const view = host.querySelector('[data-glass="real"]')!;
  assert.ok(view);
  const s = style(view);
  assert.deepEqual([s.width, s.height, s.borderRadius], [44, 44, 22]);
  assert.equal(s.borderWidth, 0.5, 'one hairline ring, in light and dark alike');
  assert.equal(s.borderColor, light.glassEdge);
  assert.equal(s.boxShadow, undefined);
  assert.equal(s.backgroundColor, light.glassFill, 'a fill lifts the disc off the page');
  assert.equal((view as HTMLElement).dataset.tint, undefined, 'icon-only glass has no tint');
});

test('the capsule is as high as a disc with round ends, the card takes its radius, text glass is the denser one', async () => {
  const host = await mount(
    createElement(
      'div',
      null,
      createElement(Glass, { shape: 'capsule' }, glyph()),
      createElement(Glass, { shape: 'card' }, glyph()),
      createElement(Glass, { shape: 'card', radius: 20, text: true }, glyph()),
    ),
  );
  const [capsule, card, text] = [...host.querySelectorAll('[data-glass="real"]')];
  assert.deepEqual([style(capsule).minHeight, style(capsule).borderRadius], [GLASS_SIZE, 22]);
  assert.equal(style(card).borderRadius, 28);
  assert.equal(style(text).borderRadius, 20);
  assert.equal(style(text).backgroundColor, light.glassText, 'text glass keeps a fill under the effect');
});

test('without the material, and under Reduce Transparency, glass is a solid fill with a 1 pt line', async () => {
  for (const [available, surface] of [
    [false, { solid: false, strong: false }],
    [true, { solid: true, strong: false }],
  ] as const) {
    (globalThis as any).__phoneLiquidGlass = available;
    (globalThis as any).__phoneSurface = surface;
    const host = await mount(createElement(Glass, { shape: 'disc' }, glyph()));
    assert.equal(host.querySelector('[data-glass]'), null);
    const s = style(host.querySelector('[data-style]'));
    assert.equal(s.backgroundColor, light.group);
    assert.equal(s.borderWidth, 1);
    assert.equal(s.borderColor, light.glassEdge);
    assert.equal(s.boxShadow, undefined);
    await act(async () => mounted.pop()!.root.unmount());
  }
});

test('Increase Contrast draws the line in ink at half strength', async () => {
  (globalThis as any).__phoneSurface = { solid: true, strong: true };
  (globalThis as any).__phoneDark = true;
  const host = await mount(createElement(Glass, { shape: 'capsule' }, glyph()));
  assert.equal(style(host.querySelector('[data-style]')).borderColor, 'rgba(239,239,239,0.500)');
  assert.equal(solidEdge(light, true), 'rgba(26,26,24,0.500)');
  assert.equal(solidEdge(light, false), light.glassEdge);
  assert.equal(withAlpha('rgba(1, 2, 3, 0.4)', 0.5), 'rgba(1, 2, 3, 0.4)', 'only #rrggbb is rewritten');
  assert.equal(solidEdge(dark, false), dark.glassEdge);
});

test('a glass button is a 44 pt labelled disc that presses, with the glass answering the touch itself', async () => {
  let n = 0;
  const host = await mount(createElement(GlassButton, { label: 'Back', onPress: () => n++ }, glyph()));
  const button = host.querySelector('button[aria-label="Back"]') as HTMLButtonElement;
  assert.deepEqual([style(button).width, style(button).height], [44, 44]);
  assert.equal(button.dataset.activeOpacity, undefined, 'real glass is not dimmed');
  assert.equal((host.querySelector('[data-glass="real"]') as HTMLElement).dataset.interactive, 'true');
  await act(async () => button.click());
  assert.equal(n, 1);
  assert.equal(
    [...host.querySelectorAll('[data-style]')].filter((e) => style(e).position === 'absolute').length,
    0,
    'no badge unless asked',
  );
});

test('without the material a button dims while held instead', async () => {
  (globalThis as any).__phoneLiquidGlass = false;
  const host = await mount(createElement(GlassButton, { label: 'Search', onPress: () => {} }, glyph()));
  const button = host.querySelector('button[aria-label="Search"]') as HTMLElement;
  assert.ok(Number(button.dataset.activeOpacity) < 1);
  const group = await mount(createElement(GlassGroup, { items: [{ key: 'view', label: 'View', onPress: () => {}, glyph: glyph() }] }));
  assert.ok(Number((group.querySelector('button[aria-label="View"]') as HTMLElement).dataset.activeOpacity) < 1);
});

test('the badge is an 8 pt accent dot inside the upper right rim of the disc that a screen reader skips', async () => {
  const host = await mount(createElement(GlassButton, { label: 'Back', onPress: () => {}, badge: true }, glyph()));
  const dot = [...host.querySelectorAll('[data-style]')].map((e) => ({ e, s: style(e) })).find(({ s }) => s.position === 'absolute')!;
  assert.deepEqual([dot.s.width, dot.s.height, dot.s.borderRadius], [8, 8, 4]);
  assert.equal(dot.s.backgroundColor, light.accent);
  assert.ok(dot.s.top >= 4 && dot.s.right >= 4, 'inside the rim, not hanging off it');
  assert.equal(dot.s.borderWidth, undefined, 'no ring');
  assert.equal((dot.e as HTMLElement).getAttribute('importantforaccessibility'), 'no');
});

test('a control smaller than 44 reaches out so that its target is 44', async () => {
  assert.equal(hitSlopFor(44), 0);
  assert.equal(hitSlopFor(36), 4);
  assert.equal(hitSlopFor(40), 2);
  const host = await mount(createElement(GlassButton, { label: 'Small', onPress: () => {}, size: 36 }, glyph()));
  assert.equal(JSON.parse(host.querySelector('button')!.dataset.hitSlop!), 4);
});

test('a group is one 44 pt capsule whose buttons are each a labelled target', async () => {
  const seen: string[] = [];
  const host = await mount(
    createElement(GlassGroup, {
      items: [
        { key: 'view', label: 'View', onPress: () => seen.push('v'), glyph: glyph() },
        { key: 'search', label: 'Search', onPress: () => seen.push('s'), glyph: glyph(), width: 52 },
      ],
    }),
  );
  assert.equal(host.querySelectorAll('[data-glass="real"]').length, 1);
  const [a, b] = ['View', 'Search'].map((l) => host.querySelector(`button[aria-label="${l}"]`) as HTMLButtonElement);
  assert.deepEqual([style(a).width, style(a).height, style(b).width, style(b).height], [44, 44, 52, 44]);
  await act(async () => a.click());
  await act(async () => b.click());
  assert.deepEqual(seen, ['v', 's']);
});

test('the New chat capsule is 56 pt of text glass with its title, and a held one is dimmed and does not press', async () => {
  let n = 0;
  const host = await mount(createElement(Capsule, { title: 'New chat', icon: glyph(), onPress: () => n++ }));
  const glass = host.querySelector('[data-glass="real"]')!;
  assert.equal(style(glass).minHeight, CAPSULE_HEIGHT);
  assert.equal(CAPSULE_HEIGHT, 56);
  assert.equal(style(glass).backgroundColor, light.glassText);
  await act(async () => (host.querySelector('button[aria-label="New chat"]') as HTMLButtonElement).click());
  assert.equal(n, 1);
  const off = await mount(createElement(Capsule, { title: 'Busy', onPress: () => n++, disabled: true }));
  const busy = off.querySelector('button[aria-label="Busy"]') as HTMLButtonElement;
  assert.equal(busy.disabled, true);
  assert.equal(style(busy).opacity, 0.45);
  // without the material there is no press of the glass itself: the capsule dims under the finger instead
  (globalThis as any).__phoneSurface = { solid: true, strong: false };
  const solid = await mount(createElement(Capsule, { title: 'Solid', onPress: () => n++ }));
  assert.equal(solid.querySelector('[data-glass="real"]'), null);
  await act(async () => (solid.querySelector('button[aria-label="Solid"]') as HTMLButtonElement).click());
  assert.equal(n, 2);
});

test('the plain fade runs from the page colour at 70 % to clear, eased, and towards the content on either edge', () => {
  const top = fadeGradient(light.bg, 'top');
  assert.ok(top.startsWith('linear-gradient(to bottom, rgba(250,249,247,0.700) 0%'));
  assert.ok(top.endsWith('rgba(250,249,247,0.000) 100%)'));
  assert.ok(fadeGradient(dark.bg, 'bottom').startsWith('linear-gradient(to top, rgba(25,25,25,0.700) 0%'));
  const shares = FADE_STEPS.map(([, share]: readonly [number, number]) => share);
  assert.ok(
    shares.every((s: number, i: number) => i === 0 || s < shares[i - 1]),
    'it only thins',
  );
  assert.equal(FADE_PEAK, 0.7);
});

test('the fade takes no touches and sits at the edge it is for, as high as asked', async () => {
  const host = await mount(createElement(FadeGradient, { edge: 'bottom', size: 128, testID: 'f' }));
  const el = host.querySelector('[data-testid="f"], [testid="f"]') ?? host.firstElementChild!;
  assert.equal(el.getAttribute('pointer-events'), 'none');
  const s = style(el);
  assert.deepEqual([s.position, s.bottom, s.height, s.top], ['absolute', 0, 128, undefined]);
  assert.ok(s.backgroundImage.startsWith('linear-gradient(to top'));
});

const FakeEdge = ({ scrollTag, edge, children }: any) => createElement('i', { 'data-native-edge': edge, 'data-tag': scrollTag }, children);
const scroller = (tag: number) => ({ current: { __tag: tag } });

test('the system edge is used on iOS 26 with a native view and a list to follow; its frame is the size asked', async () => {
  setNativeEdge(FakeEdge);
  const host = await mount(createElement(EdgeBlur, { edge: 'top', size: 120, scroller: scroller(41) }));
  const native = host.querySelector('[data-native-edge]') as HTMLElement;
  assert.equal(native.dataset.nativeEdge, 'top');
  assert.equal(native.dataset.tag, '41');
  const frame = host.querySelector('[data-testid="edge-blur-system"], [testid="edge-blur-system"]') ?? host.firstElementChild!;
  assert.equal(style(frame).height, 120);
  assert.equal(frame.getAttribute('pointer-events'), 'box-none', 'the frame takes no touch of its own, its children do');
});

test('it follows a list that is replaced and a header that grows', async () => {
  setNativeEdge(FakeEdge);
  const ref = scroller(5);
  const host = await mount(createElement(EdgeBlur, { edge: 'top', size: 100, scroller: ref }));
  ref.current = { __tag: 9 } as any;
  const root = mounted[0].root;
  await act(async () => root.render(createElement(EdgeBlur, { edge: 'top', size: 140, scroller: ref })));
  assert.equal((host.querySelector('[data-native-edge]') as HTMLElement).dataset.tag, '9');
  assert.equal(style(host.firstElementChild).height, 140);
});

test('a list that hands out its own scroll view (FlashList) is followed through it', () => {
  assert.equal(scrollTagOf({ current: { getNativeScrollRef: () => ({ __tag: 77 }) } }), 77);
  assert.equal(scrollTagOf({ current: null }), null);
  assert.equal(scrollTagOf(undefined), null);
  assert.equal(scrollTagOf({ current: { getNativeScrollRef: () => null } }), null);
});

test('the plain gradient is drawn instead without a native view, below iOS 26, on a solid surface and without a list', async () => {
  const gradient = '[data-testid="edge-blur-gradient"], [testid="edge-blur-gradient"]';
  // no native view in the build
  let host = await mount(createElement(EdgeBlur, { edge: 'top', size: 90, scroller: scroller(1) }));
  assert.ok(host.querySelector(gradient));
  assert.equal(host.querySelector('[data-native-edge]'), null);
  // below iOS 26
  setNativeEdge(FakeEdge);
  (globalThis as any).__phoneOsVersion = 18;
  host = await mount(createElement(EdgeBlur, { edge: 'top', size: 90, scroller: scroller(1) }));
  assert.equal(host.querySelector('[data-native-edge]'), null);
  assert.ok(host.querySelector(gradient));
  // Reduce Transparency
  delete (globalThis as any).__phoneOsVersion;
  (globalThis as any).__phoneSurface = { solid: true, strong: false };
  host = await mount(createElement(EdgeBlur, { edge: 'bottom', size: 128, scroller: scroller(1) }));
  assert.equal(host.querySelector('[data-native-edge]'), null);
  assert.ok(style(host.querySelector(gradient)).backgroundImage.startsWith('linear-gradient(to top'));
  // no list to follow
  delete (globalThis as any).__phoneSurface;
  host = await mount(createElement(EdgeBlur, { edge: 'top', size: 90 }));
  assert.equal(host.querySelector('[data-native-edge]'), null);
  assert.ok(host.querySelector(gradient));
});

test('the controls inside the edge blur are held by the native view on iOS 26 and drawn over the gradient elsewhere, and still press', async () => {
  let n = 0;
  const controls = () => createElement(GlassButton, { label: 'Back', onPress: () => n++ }, glyph());
  setNativeEdge(FakeEdge);
  let host = await mount(createElement(EdgeBlur, { edge: 'top', size: 100, scroller: scroller(3) }, controls()));
  assert.ok(
    host.querySelector('[data-native-edge] button[aria-label="Back"]'),
    'the system takes the effect shape from the controls it holds',
  );
  await act(async () => (host.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
  setNativeEdge(null);
  host = await mount(createElement(EdgeBlur, { edge: 'bottom', size: 128 }, controls()));
  assert.equal(host.querySelector('[data-native-edge]'), null);
  assert.ok(host.querySelector('[data-testid="edge-blur-gradient"], [testid="edge-blur-gradient"]'));
  await act(async () => (host.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
  assert.equal(n, 2);
});

test('the icon of a system menu fills the 44 point square its button is drawn in, so a finger beside the dots is heard', async () => {
  const iconPath = '../mobile/src/ui/ds/SystemMenuIcon';
  const { SystemMenuIcon } = await import(iconPath);
  const host = await mount(createElement(SystemMenuIcon, { name: 'ellipsis' }));
  assert.deepEqual(JSON.parse(host.querySelector<HTMLElement>('[data-symbol="ellipsis"]')!.dataset.modifiers!), [
    { type: 'frame', width: GLASS_SIZE, height: GLASS_SIZE },
    { type: 'contentShape', shape: 'rectangle' },
  ]);
});
