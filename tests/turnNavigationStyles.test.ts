import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { appCss } from './support/app-css.ts';
import { paletteToken } from './support/palette.ts';
import { defined } from './support/defined.ts';

const styles = [readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8'), appCss()].join('\n');

// Codex's rail: each mark is a 2px line 26px long that scales from the left, 6px at rest. The hovered (or scrubbed)
// mark grows to full length, its neighbors to 70/40/20% (data-neighbor-distance). Every turn on screen is current and
// is marked by color, which it gives up while another mark is hovered; a bookmark adds a dot and full opacity.
const CALC = /^(scaleX|translateX)\(calc\(([\d.+\-*/() px]+)\)\)$/;
/** The length in px a mark's line draws (its scale times the marker's width), or where its bookmark dot starts. */
const drawn = (transform: string, width: number) => {
  const [, kind, expression] = defined(CALC.exec(transform), transform);
  const value = Number(Function(`return ${expression.replaceAll('px', '')}`)());
  return Math.round((kind === 'scaleX' ? value * width : value) * 100) / 100;
};
/** The narrow pane's rules applied unconditionally: happy-dom evaluates no container query. */
const narrow = (() => {
  const start = styles.indexOf('@container conversation (max-width: 480px) {');
  assert.ok(start >= 0, 'the narrow conversation rules exist');
  let depth = 0;
  for (let i = styles.indexOf('{', start); i < styles.length; i++) {
    if (styles[i] === '{') depth++;
    else if (styles[i] === '}' && --depth === 0) return styles.slice(styles.indexOf('{', start) + 1, i);
  }
  throw new Error('unterminated container rule');
})();
const marks = (list: string) => `<nav class="turn-navigation"><div class="turn-navigation-list">${list}</div></nav>`;
const mark = (classes = '', attributes = '', bookmarked = false) =>
  `<button class="turn-navigation-mark ${classes}" ${attributes}><span class="turn-navigation-marker"><span class="turn-navigation-marker-line"></span>${
    bookmarked ? '<span class="turn-navigation-bookmark-dot"></span>' : ''
  }</span></button>`;

for (const theme of ['light', 'dark']) {
  test(`${theme}: marks keep Codex's geometry at rest; hover and its neighbors scale them, and current and bookmark keep their colors`, async () => {
    const window = new Window();
    try {
      const document = window.document;
      document.documentElement.setAttribute('data-theme', theme);
      const style = document.createElement('style');
      style.textContent = styles;
      document.head.append(style);
      const render = (list: string) => {
        document.body.innerHTML = marks(list);
        return [...document.querySelectorAll('.turn-navigation-marker')].map((marker) => ({
          marker: window.getComputedStyle(marker),
          line: window.getComputedStyle(marker.firstElementChild!),
        }));
      };
      const rest = paletteToken(theme, '--text-3');
      const strong = paletteToken(theme, '--text');

      const button = (() => {
        render(mark());
        return window.getComputedStyle(document.querySelector('.turn-navigation-mark')!);
      })();
      assert.equal(button.width, '36px');
      assert.equal(button.height, '10px');

      // at rest: equal length; the current mark stands out by color only, a bookmark by opacity and its dot
      const idle = render(mark() + mark('current') + mark('bookmarked', '', true));
      assert.deepEqual(
        idle.map((m) => [m.marker.width, m.marker.height]),
        Array(3).fill(['26px', '2px']),
      );
      assert.deepEqual(
        idle.map((m) => drawn(m.line.transform, 26)),
        Array(3).fill(6),
      );
      assert.equal(idle[0].marker.color, rest);
      assert.equal(idle[0].marker.opacity, '.4');
      assert.equal(idle[1].marker.color, strong);
      assert.equal(idle[1].marker.opacity, '.6');
      assert.equal(idle[2].marker.opacity, '1');
      const dot = window.getComputedStyle(document.querySelector('.turn-navigation-bookmark-dot')!);
      assert.equal(dot.width, '2px');
      assert.equal(drawn(dot.transform, 26), 6);

      // hovering: the hovered mark at full length, its neighbors at 70/40/20%, and the current mark yields
      const hover = render(
        mark('', 'data-neighbor-distance="3"') +
          mark('', 'data-neighbor-distance="2"') +
          mark('current', 'data-neighbor-distance="1"') +
          mark('hovered') +
          mark('current hovered'),
      );
      assert.deepEqual(
        hover.map((m) => drawn(m.line.transform, 26)),
        [10, 14, 20, 26, 26],
      );
      assert.equal(hover[2].marker.color, rest);
      assert.equal(hover[2].marker.opacity, '.4');
      assert.equal(hover[3].marker.color, strong);
      assert.equal(hover[3].marker.opacity, '1');
      assert.equal(hover[4].marker.color, strong);
    } finally {
      await window.happyDOM.close();
    }
  });
}

test('a narrow pane keeps the rail inset from its edge and fits full marks and bookmark dots before the transcript', async () => {
  const window = new Window();
  try {
    const document = window.document;
    const style = document.createElement('style');
    style.textContent = `${styles}\n${narrow}`;
    document.head.append(style);
    // Transcript controls that reach left of the column with a negative margin: a message's actions and Show more.
    document.body.innerHTML = `<div class="thread-scroll-wrap">${marks(mark() + mark('hovered', '', true))}<div class="thread-column"><div class="message-actions"></div><button class="fold-more"></button></div></div>`;
    const rail = window.getComputedStyle(document.querySelector('.turn-navigation')!);
    // The rail no longer hugs the pane's left edge (it sat 4px from the sidebar's border).
    assert.equal(rail.left, '12px');
    assert.equal(rail.width, '24px');
    const left = Number.parseFloat(rail.left);
    const right = left + Number.parseFloat(rail.width);
    const buttons = [...document.querySelectorAll('.turn-navigation-mark')].map((b) => window.getComputedStyle(b));
    assert.deepEqual(
      buttons.map((b) => b.width),
      ['24px', '24px'],
    );
    const markers = [...document.querySelectorAll('.turn-navigation-marker')].map((m) => window.getComputedStyle(m));
    assert.deepEqual(
      markers.map((m) => m.width),
      ['20px', '20px'],
    );
    const lines = [...document.querySelectorAll('.turn-navigation-marker-line')].map((l) => window.getComputedStyle(l));
    assert.deepEqual(
      lines.map((l) => drawn(l.transform, 20)),
      [6, 20],
    );
    const dot = window.getComputedStyle(document.querySelector('.turn-navigation-bookmark-dot')!);
    const dotEnd = Number.parseFloat(dot.left) + drawn(dot.transform, 20) + Number.parseFloat(dot.width);
    assert.ok(dotEnd <= Number.parseFloat(rail.width), `the bookmark dot (${dotEnd}px) stays inside the rail`);
    // The marks' click targets end before the transcript column and before any control reaching left of it, so a click
    // on a message's copy button or Show more never lands on a mark.
    const column = window.getComputedStyle(document.querySelector('.thread-column')!).width;
    const gutter = Number(defined(/^calc\(100% - (\d+)px\)$/.exec(column), column)[1]) / 2;
    const reach = Math.min(
      ...['.message-actions', '.fold-more'].map((selector) =>
        Number.parseFloat(window.getComputedStyle(document.querySelector(selector)!).marginLeft),
      ),
    );
    assert.ok(reach < 0, `a transcript control reaches left of the column (${reach}px)`);
    assert.ok(right < gutter + reach, `the rail (${left}-${right}px) ends before transcript controls (${gutter + reach}px)`);
  } finally {
    await window.happyDOM.close();
  }
});

test('file lists scroll within a bounded card while pagination and collapse stay outside', async () => {
  const window = new Window();
  try {
    const style = window.document.createElement('style');
    style.textContent = styles;
    window.document.head.append(style);
    window.document.body.innerHTML =
      '<div class="edited-files"><div class="edited-file-list"></div><div class="edited-pagination"></div><button class="edited-expand">Show less</button></div>';
    const list = window.document.querySelector('.edited-file-list')!;
    const computed = window.getComputedStyle(list);
    assert.equal(computed.maxHeight, '360px');
    assert.equal(computed.overflowY, 'auto');
    assert.equal(list.contains(defined(window.document.querySelector('.edited-expand'))), false);
    assert.equal(list.contains(defined(window.document.querySelector('.edited-pagination'))), false);
  } finally {
    await window.happyDOM.close();
  }
});
