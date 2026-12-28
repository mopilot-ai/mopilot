// The chat surface's UIKit side cannot run on a Mac, so these read its Swift for the rules of the review that no driver can reach: main-queue functions, a glide that stops when the reader owns the list, pausing instead of forgetting, the status bar tap given back, and which touches count.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const dir = new URL('../mobile/modules/mopilot-chat-surface/ios/', import.meta.url).pathname;
const read = (name: string) => readFileSync(`${dir}${name}`, 'utf8');
const module_ = read('ChatSurfaceModule.swift');
const view = read('ChatSurfaceView.swift');
const parts = read('ChatSurfaceParts.swift');
const finding = read('ChatSurfaceFinding.swift');

/** The body of the first `func name` in a source, up to the closing brace at the same indent. */
function body(source: string, signature: string): string {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `${signature} not found`);
  const line = source.lastIndexOf('\n', start) + 1;
  const indent = source.slice(line, start).length - source.slice(line, start).trimStart().length;
  const end = source.indexOf(`\n${' '.repeat(indent)}}`, start);
  return source.slice(start, end);
}

test('every function of the module runs on the main queue (Expo runs a view function on a background queue unless told), and the view checks it in debug builds', () => {
  const functions = module_.split('AsyncFunction(').slice(1);
  assert.deepEqual(
    functions.map((text) => /^"(\w+)"\)/.exec(text)?.[1]),
    ['openMenu', 'pin', 'toEnd', 'scrollTo'],
  );
  // the queue stands behind the brace that closes the function, on the same line or on one of its own
  for (const text of functions) assert.match(text, /\}\.runOnQueue\(\.main\)$/m, text.split('\n', 1)[0]);
  for (const name of ['func pin(', 'func toEnd(', 'func scrollTo(']) {
    assert.match(body(view, name), /mainOnly\(\)/, `${name} checks the queue`);
  }
  assert.match(body(view, 'private func mainOnly('), /#if DEBUG[\s\S]*dispatchPrecondition\(condition: \.onQueue\(\.main\)\)[\s\S]*#endif/);
});

test("a glide's first frame is one frame of the display, never the time since the display link's timestamp 0", () => {
  assert.match(parts, /private var last: CFTimeInterval\?/);
  assert.doesNotMatch(
    parts,
    /last = link\.timestamp\s*\n\s*self\.link = link/,
    'init must not start the clock at a timestamp that is still 0',
  );
  assert.match(
    body(parts, 'private func fire('),
    /ChatSpring\.frameTime\(timestamp: link\.timestamp, last: last, nominal: link\.targetTimestamp - link\.timestamp\)/,
  );
});

test('a glide of ours ends when the reader owns the list: in the same frame as the event, and at its next step', () => {
  assert.match(body(view, 'private func step('), /glide != nil, core\.glideTarget\(geometry\(\)\) == nil \{ stopGlide\(\) \}/);
  const tick = body(view, 'private func tick(');
  assert.match(tick, /guard let target = core\.glideTarget\(g\) else \{\s*stopGlide\(\)\s*return\s*\}/);
  assert.match(tick, /target: target, dt: dt/);
});

test('what the surface remembers of a write is the offset UIKit holds after it: it rounds to whole pixels, and a layout in the middle of a glide would read the difference as "something else moved the list" and drop the pin or the following', () => {
  const set = body(view, 'private func setOffset(');
  assert.match(set, /list\.contentOffset = CGPoint\([^\n]+\)\n(\s*\/\/[^\n]*\n)*\s*knownOffset = list\.contentOffset\.y$/);
  // every other place that remembers one read it from the list as well
  const kept = [...view.matchAll(/knownOffset = ([^\n]+)/g)].map((m) => m[1]);
  assert.deepEqual(kept, ['y', 'list.contentOffset.y', 'list.contentOffset.y']);
  assert.match(body(view, 'private func classifyOffset('), /let y = list\.contentOffset\.y\n[\s\S]*knownOffset = y\n/);
});

test("leaving the window only pauses (the glide and the touch state go), the reader's place is kept; the full teardown is for unmount, recycling, switching off and a list that left", () => {
  assert.match(body(view, 'override func didMoveToWindow('), /if window == nil \{ pause\(\) \}/);
  const pause = body(view, 'private func pause(');
  assert.match(pause, /stopGlide\(\)/);
  for (const forgotten of ['core = ', 'contentInset', 'startOver', 'list = nil', 'detach()']) {
    assert.ok(!pause.includes(forgotten), `pause must not touch ${forgotten}`);
  }
  assert.match(body(view, 'override func prepareForRecycle('), /detach\(\)/);
  assert.match(view, /deinit \{ detach\(\) \}/);
  assert.match(view, /if enabled \{ setNeedsLayout\(\) \} else \{ detach\(\) \}/);
  // startOver is set when a list is attached (a new one or another chat), never by leaving the window
  assert.match(body(view, 'private func attach('), /startOver = true/);
  assert.match(body(view, 'private func attach('), /if held\.isDescendant\(of: self\) \{ return true \}/);
});

test('the sweep remembers every scroll view whose status bar tap it turned off, and detach gives them back (React Native recycles them without resetting it)', () => {
  assert.match(view, /let swept = NSHashTable<UIScrollView>\.weakObjects\(\)/);
  assert.match(finding, /scroll\.scrollsToTop = false\s*\n\s*self\.swept\.add\(scroll\)/);
  assert.match(
    body(view, 'func detach('),
    /for scroll in swept\.allObjects \{ scroll\.scrollsToTop = true \}\s*\n\s*swept\.removeAllObjects\(\)/,
  );
  // a row's scroller that left while the chat stays open is given back by the next sweep, before the chat's own are turned off
  assert.match(
    body(finding, 'func keepStatusBarTapForList('),
    /for scroll in self\.swept\.allObjects where !scroll\.isDescendant\(of: self\) \{\s*scroll\.scrollsToTop = true\s*self\.swept\.remove\(scroll\)\s*\}[\s\S]*func walk\(/,
  );
});

test('only a touch on the list is a finger on it: the recognizer asks the surface, which refuses the dock and what is outside the list', () => {
  assert.match(
    body(parts, 'func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive'),
    /onList\?\(touch\.location\(in: view\)\) \?\? true/,
  );
  assert.match(body(view, 'private func attach('), /touch\.onList = \{ \[weak self\] point in self\?\.isOnList\(point\) \?\? false \}/);
  const onList = body(finding, 'func isOnList(');
  assert.match(onList, /ChatTouch\.isOnList\(point, list: convert\(list\.bounds, from: list\)\) \{/);
  assert.doesNotMatch(
    onList,
    /dock\.bounds/,
    'the dock is a clear strip as wide as the screen: only what stands in it takes a touch from the list',
  );
});

test("a touch on what the dock draws above its edge (the jump disc, a menu) is not the list's: the dock is asked with its own hit test, in its own coordinates", () => {
  assert.match(body(finding, 'func isOnList('), /dock\.draws\(at: dock\.convert\(at, from: self\)\)/);
  assert.match(read('KeyboardDockView.swift'), /func draws\(at point: CGPoint\) -> Bool \{ hitTest\(point, with: nil\) != nil \}/);
});

test('of two marks with one id the higher one counts, by its converted place', () => {
  assert.match(
    body(finding, 'func rowTop('),
    /ChatMarkChoice\.highest\(marks\.allObjects\.filter \{ \$0\.window != nil \}\.map \{ \$0\.convert\(\.zero, to: list\)\.y \}\)/,
  );
});

test('the surface says its mode with every state, and says it again when a pin it waited for was dropped', () => {
  assert.match(
    body(view, 'private func publish('),
    /onState\(\["following": status\.following, "away": status\.away, "mode": status\.mode\]\)/,
  );
  assert.match(
    body(view, 'private func commands('),
    /\} else if CACurrentMediaTime\(\) - wanted\.since > 1 \{\s*\/\/[^\n]*\n\s*pin = nil\s*\n\s*lastStatus = nil/,
  );
});

test('what the review found unused or spiked is gone: reveal, the window frame, the lift event, the rest inset, the trace and the frame probe', () => {
  const all = [
    'ChatScroll',
    'ChatRowShift',
    'ChatSurfaceView',
    'ChatSurfaceParts',
    'ChatSurfaceFinding',
    'ChatSurfaceModule',
    'KeyboardDockView',
    'ChatMarkView',
    'ChatSurfaceTouch',
  ]
    .map((name) => read(`${name}.swift`))
    .join('\n');
  for (const gone of ['reveal', 'windowFrame', 'onLift', 'restInset', 'ChatTrace', 'FrameProbe', 'frameLine', 'freeGoal']) {
    assert.ok(!all.includes(gone), `${gone} is still there`);
  }
});

test('the pinned row is looked at before every commit: rows that change places over it need not change the size of the content', () => {
  assert.match(read('ChatSurfaceView.swift'), /watch = BeforeCommit \{ \[weak self\] in self\?\.lookAtPin\(\) \}/);
  assert.match(read('ChatSurfaceView.swift'), /observations = \[\]\n\s*watch = nil/, 'and no longer than the list is held');
  assert.match(read('ChatSurfaceFinding.swift'), /abs\(top - seenRowTop\) > 0\.5[^\n]*\n\s*setNeedsLayout\(\)/);
  // before Core Animation's own observer (2,000,000), so the row is never seen out of its place
  assert.match(read('ChatSurfaceParts.swift'), /order = 1_999_000[\s\S]*beforeWaiting/);
});

test('no Swift file of the module is over 500 lines', () => {
  for (const name of [
    'ChatScroll',
    'ChatRowShift',
    'ChatSurfaceView',
    'ChatSurfaceParts',
    'ChatSurfaceFinding',
    'ChatSurfaceModule',
    'KeyboardDockView',
  ]) {
    assert.ok(read(`${name}.swift`).split('\n').length <= 500, name);
  }
});

test('rows that moved with a content change are followed before the change counts as one at the end, from the offset of the last layout, and only while the end is followed', () => {
  const layout = body(view, 'override func layoutSubviews(');
  const order = ['for event in began.drain()', 'followRows(list)', 'classifyOffset(list)', 'step(.content)', 'places = core.mode == .end'];
  const at = order.map((part) => layout.indexOf(part));
  assert.ok(
    at.every((place, i) => place > (at[i - 1] ?? 0)),
    `${order.join(' < ')}: ${at.join(' ')}`,
  );
  const follow = body(view, 'private func followRows(');
  assert.match(follow, /guard core\.mode == \.end, seenContent != list\.contentSize\.height, !places\.isEmpty else \{ return false \}/);
  assert.match(follow, /sight: offsetBefore \+ topInset\)/);
  assert.match(follow, /step\(\.rowsShifted\(shift\)\)\s*offsetBefore \+= shift\s*seenContent \+= shift\s*return true/);
  assert.match(
    layout,
    /if shifted \|\| seenContent != list\.contentSize\.height \{\s*step\(\.content\)/,
    'the end is looked at after every shift: the content may be shorter than the view now',
  );
  assert.match(body(finding, 'func rowViews('), /\.filter \{ \$0\.alpha == 1 \}/, 'a row that fades out where it stood is no measure');
  // React Native may have moved the offset by the same already (its own rule is on until JavaScript hears that the end is followed again): the place is worked out from the last layout, never added twice
  assert.match(body(view, 'private func step('), /case \.rowsShifted: g\.offset = offsetBefore/);
});

test('what waits under a running reply is held with the very motion the page goes up with, by as much as the reply grew, and only then', () => {
  const step = body(view, 'private func step(');
  assert.match(
    step,
    /case \.content where core\.mode == \.end:[\s\S]*under = viewsUnder\(grew: g\.content - seenContent\)\s*g\.holding = !under\.isEmpty/,
  );
  assert.match(
    step,
    /write\(answer, g\)\s*if answer\.move == \.ease \{ under\.forEach \{ ease\(\$0\.layer, "position\.y", from: seenContent - g\.content\) \} \}/,
    'nothing is held when the page is set at once (Reduce Motion) or still glides from afar',
  );
  assert.match(
    body(view, 'private func write('),
    /setOffset\(target\)\s*ease\(list\.layer, "bounds\.origin\.y", from: g\.offset - target\)/,
  );
  const under = body(finding, 'func viewsUnder(');
  assert.match(under, /guard let list, streaming, grew > 0 else \{ return \[\] \}/, 'only while a turn runs');
  assert.match(under, /!\$0\.subviews\.isEmpty/, 'the empty place at the end of a turn is nothing to hold');
});

test('a glide goes on when the list moves with its rows, and takes no step on rows the surface has not seen yet', () => {
  assert.match(body(view, 'private func write('), /case \.along: setOffset\(target\)\n\s*case \.now, \.withKeyboard:/);
  assert.match(
    body(view, 'private func tick('),
    /^[^\n]*\n\s*\/\/[^\n]*\n\s*if contentTouched \{ layoutIfNeeded\(\) \}\n\s*guard list != nil, let glide else \{ return \}/,
  );
});
