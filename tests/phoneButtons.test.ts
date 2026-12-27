// The look of a button that cannot be used now, and of the selected segment: legible in both themes, not a faded copy of the active one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const uiPath = '../mobile/src/components/ui';
const segPath = '../mobile/src/components/Segmented';
const themePath = '../mobile/src/theme';
const { Button } = await import(uiPath);
const { Segmented } = await import(segPath);
const { themes } = await import(themePath);

async function render(node: any, dark: boolean) {
  (globalThis as any).__phoneDark = dark;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    host,
    done: async () => {
      delete (globalThis as any).__phoneDark;
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const colourOf = (host: HTMLElement, text: string) => {
  const el = [...host.querySelectorAll('span[data-style]')].find((n) => n.textContent === text) as HTMLElement;
  return JSON.parse(el.dataset.style!).color;
};

for (const scheme of ['light', 'dark'] as const) {
  test(`a main button that cannot be used reads in the quiet ink, a secondary one just fades (${scheme})`, async () => {
    const t = themes[scheme];
    const main = await render(createElement(Button, { title: 'Continue', onPress: () => {}, disabled: true }), scheme === 'dark');
    assert.equal(colourOf(main.host, 'Continue'), t.ink3);
    await main.done();
    const live = await render(createElement(Button, { title: 'Continue', onPress: () => {} }), scheme === 'dark');
    assert.equal(colourOf(live.host, 'Continue'), t.btnInk);
    await live.done();
    const secondary = await render(
      createElement(Button, { title: 'Later', onPress: () => {}, disabled: true, secondary: true }),
      scheme === 'dark',
    );
    assert.equal(colourOf(secondary.host, 'Later'), t.ink);
    await secondary.done();
    const segments = await render(
      createElement(Segmented, {
        items: [
          { key: 'a', label: 'One' },
          { key: 'b', label: 'Two' },
        ],
        selected: 'a',
      }),
      scheme === 'dark',
    );
    // Claude's control: both labels in ink, the selected one a lighter pill (white on light) on the sunken track, with no shadow
    assert.equal(colourOf(segments.host, 'One'), t.ink);
    assert.equal(colourOf(segments.host, 'Two'), t.ink);
    // the pill is one view that slides under the options (drawn once the track is measured)
    await act(async () => (globalThis as any).__phoneOnLayout({ nativeEvent: { layout: { width: 200 } } }));
    const pill = JSON.parse(
      [...segments.host.querySelectorAll('[data-style]')]
        .find((n) => JSON.parse(n.getAttribute('data-style')!).backgroundColor === t.segment)!
        .getAttribute('data-style')!,
    );
    assert.equal(pill.shadowOpacity, undefined, 'the track is what sets it off');
    assert.notEqual(t.segment, t.fill2);
    assert.equal(
      JSON.parse(segments.host.querySelector('button[aria-label="Two"]')!.getAttribute('data-style')!).backgroundColor,
      undefined,
    );
    await segments.done();
  });
}

test('the composer’s discs: the one primary action is in ink, one that cannot be used is a quiet fill, the others stand back', async () => {
  const partsPath = '../mobile/src/components/ComposerParts';
  const { ComposerDisc, stopIcon } = await import(partsPath);
  for (const scheme of ['light', 'dark'] as const) {
    const t = themes[scheme];
    const looks: [string, object, string, string][] = [
      ['primary', { tone: 'ink' }, t.btn, t.btnInk],
      ['primary, not now', { tone: 'ink', disabled: true }, t.fill2, t.ink3],
      ['beside it', {}, t.fill, t.ink],
      ['a glyph alone', { tone: 'plain' }, 'transparent', t.ink],
      ['a glyph, not now', { tone: 'plain', disabled: true }, 'transparent', t.ink3],
    ];
    for (const [name, props, ground, ink] of looks) {
      let drawn = '';
      const icon = (colour: string) => ((drawn = colour), null);
      const r = await render(createElement(ComposerDisc, { label: 'Do it', onPress: () => {}, icon, ...props }), scheme === 'dark');
      const disc = r.host.querySelector('button[aria-label="Do it"]') as HTMLButtonElement;
      const style = JSON.parse(disc.dataset.style!);
      assert.deepEqual([style.backgroundColor, drawn, style.width, style.height], [ground, ink, 36, 36], `${name} (${scheme})`);
      assert.equal(disc.disabled, 'disabled' in props, name);
      await r.done();
    }
  }
  const square = await render(stopIcon(false)('#123456'), false);
  assert.equal(JSON.parse((square.host.firstElementChild as HTMLElement).dataset.style!).backgroundColor, '#123456');
  await square.done();
  const spinner = await render(stopIcon(true)('#123456'), false);
  assert.ok(spinner.host.querySelector('[role="progressbar"]'), 'from the tap until the turn has ended');
  await spinner.done();
});

test('a quiet danger button is red text on the secondary fill, and a section label is a quiet small-caps heading', async () => {
  const uiModule = await import(uiPath);
  for (const scheme of ['light', 'dark'] as const) {
    const t = themes[scheme];
    const v = await render(
      createElement('div', null, [
        createElement(Button, { key: 'b', title: 'Sign out', onPress: () => {}, secondary: true, quietDanger: true }),
        createElement(uiModule.SectionLabel, { key: 's' }, 'Account'),
      ]),
      scheme === 'dark',
    );
    assert.equal(colourOf(v.host, 'Sign out'), t.bad);
    assert.equal(colourOf(v.host, 'Account'), t.ink3);
    assert.ok(v.host.querySelector('[role="header"]'), 'a heading for a screen reader');
    await v.done();
  }
});
