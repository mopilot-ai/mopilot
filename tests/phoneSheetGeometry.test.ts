// The sheet card's measured geometry, the pull-versus-scroll rule, popover placement at every corner and on a 375 x 667 phone, and the row overflow rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const geometryPath = '../mobile/src/components/sheetGeometry';
const rowPath = '../mobile/src/components/rowLayout';
const placePath = '../mobile/src/ui/ds/popoverPlace';
const { bottomRadius, maxSheetHeight, cardHeight, pullStep, SHEET_INSET, TOP_RADIUS } = await import(geometryPath);
const { valueBelow, letterWidth, rowHeight, ROW_HEIGHT, ROW_HEIGHT_WITH_DETAIL } = await import(rowPath);
const { placePopover, valuesBelow } = await import(placePath);

test('the bottom radius is the screen corner minus the 8 pt inset, and 36 for square or unknown screens', () => {
  assert.equal(bottomRadius(428, 926), 45.33);
  assert.equal(bottomRadius(393, 852), 47);
  assert.equal(bottomRadius(402, 874), 54);
  // the window may be asked in either orientation
  assert.equal(bottomRadius(926, 428), 45.33);
  // a home-button phone has square corners; an iPad or a simulator size nobody listed is unknown
  assert.equal(bottomRadius(375, 667), 36);
  assert.equal(bottomRadius(820, 1180), 36);
  assert.equal(TOP_RADIUS, 36);
});

test('the card stops 8 pt under the safe top and 8 pt above the bottom edge', () => {
  assert.equal(maxSheetHeight(926, 59), 926 - 59 - 16);
  // a home-button phone: the status bar is 20
  assert.equal(maxSheetHeight(667, 20), 667 - 20 - 16);
  assert.equal(maxSheetHeight(100, 200), 0);
  assert.equal(SHEET_INSET, 8);
});

test('the card is as tall as its header, content and footer until the large detent, then the content scrolls and the header and footer stay', () => {
  assert.deepEqual(cardHeight(76, 300, 0, 800), { height: 376, scrolls: false });
  assert.deepEqual(cardHeight(76, 300, 80, 456), { height: 456, scrolls: false });
  assert.deepEqual(cardHeight(76, 700, 80, 851), { height: 851, scrolls: true });
  assert.deepEqual(cardHeight(76, 700, 0, 600), { height: 600, scrolls: true });
});

test('a pull that starts on the header drags the card at once', () => {
  assert.deepEqual(pullStep(true, 0, 30, 0), { dy: 30, base: 0 });
  // even when the content below is scrolled, the header pulls
  assert.deepEqual(pullStep(true, 120, 30, 0), { dy: 30, base: 0 });
});

test('a pull that starts in scrolled content scrolls first: the card stays, and the pull begins from where the content reached its top', () => {
  // the content has 90 pt above it: the finger's travel scrolls it, the card does not move
  assert.deepEqual(pullStep(false, 90, 40, 0), { dy: 0, base: 40 });
  // the content reached its top after 40 pt of travel; the next 25 pt pull the card
  assert.deepEqual(pullStep(false, 0, 65, 40), { dy: 25, base: 40 });
  // a finger moving back up past where the pull began hands the touch to the content again
  assert.deepEqual(pullStep(false, 0, 30, 40), { dy: 0, base: 30 });
});

test('a pull that starts in content already at its top drags the card', () => {
  assert.deepEqual(pullStep(false, 0, 12, 0), { dy: 12, base: 0 });
});

const W = 428;
const H = 926;
const insets = { top: 59, bottom: 34, left: 0, right: 0 };
const size = { width: 250, height: 296 };
const at = (anchor: any, grow: any, win = { width: W, height: H }, inset = insets, s = size) =>
  placePopover({ anchor, grow, size: s, window: win, insets: inset });

test("up-right: the plus menu shares the composer capsule's left and bottom edge and covers it", () => {
  const composer = { x: 16, y: 785, width: 396, height: 56 };
  const p = at(composer, 'up-right');
  assert.equal(p.left, 16);
  assert.equal(p.top + p.height, 841);
  assert.deepEqual(p.origin, { x: 0, y: p.height });
  assert.equal(p.grow, 'up-right');
  assert.equal(p.scrolls, false);
});

test("down-left: the header menu shares the capsule's top and right edge", () => {
  const capsule = { x: 309, y: 59, width: 99, height: 44 };
  const p = at(capsule, 'down-left');
  assert.equal(p.left + p.width, 408);
  assert.equal(p.top, 59);
  assert.deepEqual(p.origin, { x: p.width, y: 0 });
  assert.equal(p.grow, 'down-left');
});

test('down-right and up-left complete the four corners', () => {
  const disc = { x: 20, y: 59, width: 44, height: 44 };
  const p = at(disc, 'down-right');
  assert.deepEqual([p.left, p.top, p.grow], [20, 59, 'down-right']);
  const control = { x: 360, y: 700, width: 44, height: 44 };
  const q = at(control, 'up-left');
  assert.equal(q.left + q.width, 404);
  assert.equal(q.top + q.height, 744);
  assert.equal(q.grow, 'up-left');
  assert.deepEqual(q.origin, { x: q.width, y: q.height });
});

test('a popover that would leave the page on the right grows to the left instead, and one that leaves at the bottom grows up', () => {
  const control = { x: 380, y: 800, width: 32, height: 32 };
  const p = at(control, 'down-right');
  assert.equal(p.grow, 'up-left');
  assert.equal(p.left + p.width, 412);
  assert.equal(p.top + p.height, 832);
});

test('with no room on either side it is shifted inside the safe area and the origin follows the control', () => {
  // a control in the middle of a short window: neither up nor down has 296 pt, so the larger side wins, capped and scrolling
  const small = { width: 375, height: 667 };
  const home = { top: 20, bottom: 0, left: 0, right: 0 };
  const control = { x: 100, y: 300, width: 44, height: 44 };
  const p = at(control, 'down-right', small, home, { width: 250, height: 700 });
  assert.equal(p.scrolls, true);
  assert.ok(p.top >= 20 && p.top + p.height <= 667, `inside the safe area: ${p.top} to ${p.top + p.height}`);
  assert.ok(p.height < 700);
  // the origin is the shared corner, kept inside the popover
  assert.ok(p.origin.y >= 0 && p.origin.y <= p.height);
});

test('with room on neither side it takes the larger one, and a control at the left edge grows to the right', () => {
  const small = { width: 375, height: 667 };
  const home = { top: 20, bottom: 0, left: 0, right: 0 };
  const low = at({ x: 100, y: 500, width: 44, height: 44 }, 'down-right', small, home, { width: 250, height: 700 });
  assert.deepEqual([low.grow, low.top, low.height, low.scrolls], ['up-right', 20, 524, true]);
  const left = at({ x: 10, y: 59, width: 44, height: 44 }, 'down-left');
  assert.deepEqual([left.grow, left.left], ['down-right', 10]);
});

test('on a 375 x 667 phone the plus menu over the composer fits above it and stays 8 pt inside the edges', () => {
  const home = { top: 20, bottom: 0, left: 0, right: 0 };
  const composer = { x: 16, y: 595, width: 343, height: 56 };
  const p = at(composer, 'up-right', { width: 375, height: 667 }, home);
  assert.equal(p.left, 16);
  assert.equal(p.top + p.height, 651);
  assert.ok(p.left >= 8 && p.left + p.width <= 367);
});

test('a control at the very left or right edge is shifted in by the 8 pt margin', () => {
  const edge = { x: 0, y: 59, width: 44, height: 44 };
  assert.equal(at(edge, 'down-right').left, 8);
  const far = { x: 384, y: 59, width: 44, height: 44 };
  const p = at(far, 'down-right');
  assert.equal(p.left + p.width, 420);
});

test('the popover is 250 wide, 272 when a value would wrap, or the width it is told', () => {
  assert.equal(valuesBelow([8, 16], false), false);
  assert.equal(valuesBelow([8, 17], false), true, 'one value without room beside its label puts them all under');
  assert.equal(valuesBelow([8], true), true, 'at large text always');
  // a window narrower than the popover caps its width
  assert.equal(at({ x: 0, y: 100, width: 10, height: 10 }, 'down-right', { width: 200, height: 800 }).width, 184);
});

test('rows are 52 high, 68 with a second line', () => {
  assert.equal(rowHeight(false), ROW_HEIGHT);
  assert.equal(rowHeight(true), ROW_HEIGHT_WITH_DETAIL);
  assert.deepEqual([ROW_HEIGHT, ROW_HEIGHT_WITH_DETAIL], [52, 68]);
});

test('a short value stays at the right; a long one, or any at large text, goes under the name so the name is never a letter a line', () => {
  assert.equal(valueBelow('Theme', undefined, false, 402), false);
  assert.equal(valueBelow('Theme', '', true, 402), false);
  assert.equal(valueBelow('Theme', 'System', false, 402), false);
  assert.equal(valueBelow('Status', 'Connected', false, 402), false);
  assert.equal(valueBelow('Computer', 'Studio Mac (this computer)', false, 402), true);
  assert.equal(valueBelow('Theme', 'System', true, 402), true);
  // a narrow phone has no room for these two on one line: the name was broken within its word there
  assert.deepEqual(
    [375, 390, 402, 440].map((screen) => valueBelow('Permissions', 'Default permissions', false, screen)),
    [true, false, false, false],
  );
  // a name of many words may wrap between them, so a short value stays beside it
  assert.equal(valueBelow('Skip alerts for the chat I have open', 'On', false, 375), false);
  // a Chinese character is as wide as two letters
  assert.equal(letterWidth('ab'), 2);
  assert.equal(letterWidth('电脑'), 4);
  assert.equal(valueBelow('电脑', '这台电脑的名字很长很长很长', false, 402), true);
  assert.equal(valueBelow('电脑', '已连接', false, 402), false);
});
