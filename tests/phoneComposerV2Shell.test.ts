// The rebuilt phone's composer pill (plan R6): the classic composer's props, labels and send rules drawn as the pill, floating over a list, and the helpers behind it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const composerPath = '../mobile/src/ui/composer/Composer';
const framePath = '../mobile/src/remote/frameLift';
const shimPath = '../mobile/src/components/Composer';
const pillPath = '../mobile/src/ui/composer/pill';
const originPath = '../mobile/src/sendOrigin';
const inputPath = '../mobile/vendor/orca/composer/input/MessageBox';
const focusPath = '../mobile/vendor/orca/composer/input/use-input-focus';
const sizePath = '../mobile/vendor/orca/composer/menus/composer-menu-size';
const stylesPath = '../mobile/vendor/orca/composer/input/composer-input-styles';
const phone = mockPhoneUi();
const { Composer: PillComposer, fieldPassthrough } = await import(composerPath);
const { Composer: ShimComposer, ClassicComposer } = await import(shimPath);
const { ComposerGrowthContext } = await import(framePath);
const { pillInset, PILL_GAP } = await import(pillPath);
const { watchLaunch, launchRise } = await import(originPath);
const { MessageBox } = await import(inputPath);
const { useInputFocus } = await import(focusPath);
const { composerMenuReservation, composerFieldAllowance, COMPOSER_MENU_MAX_HEIGHT } = await import(sizePath);
const { MESSAGE_MIN_HEIGHT } = await import(stylesPath);

after(() => phone.set('classic'));

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const button = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
const field = (host: HTMLElement) => host.querySelector('input') as HTMLInputElement & Record<string, any>;
const menuShown = (host: HTMLElement, label: string) => {
  for (let el = button(host, label)?.parentElement; el; el = el.parentElement) {
    const style = el.dataset.style && JSON.parse(el.dataset.style);
    if (style?.display) return style.display === 'flex';
  }
  throw new Error(`no menu around ${label}`);
};
const props = (over: Record<string, unknown> = {}) => ({
  draft: '',
  setDraft: () => {},
  placeholder: 'Message this chat',
  focusKey: 'message',
  autoFocus: false,
  running: false,
  disabled: false,
  stopDisabled: false,
  send: () => {},
  stop: () => {},
  ...over,
});
const STOP = 'Stop this chat’s turn';

test('the pill sends, stops a running turn with nothing typed, and shows both when a follow-up is typed', async () => {
  const calls: string[] = [];
  const handlers = { send: () => calls.push('send'), stop: () => calls.push('stop') };
  const idle = await mount(createElement(PillComposer, props({ draft: 'hi', ...handlers })));
  assert.equal(button(idle.host, STOP), null);
  await click('Send message');
  assert.deepEqual(calls, ['send']);
  await idle.done();

  const running = await mount(createElement(PillComposer, props({ running: true, ...handlers })));
  assert.equal(button(running.host, 'Send message'), null, 'a running turn with nothing typed shows only Stop');
  await click(STOP);
  assert.deepEqual(calls, ['send', 'stop']);
  await running.done();

  const typing = await mount(createElement(PillComposer, props({ running: true, draft: 'also do this', ...handlers })));
  assert.ok(button(typing.host, 'Send message'));
  assert.equal(typing.host.querySelectorAll(`button[aria-label="${STOP}"]`).length, 1, 'Send plus one smaller Stop');
  await click(STOP);
  await click('Send message');
  assert.deepEqual(calls.slice(-2), ['stop', 'send']);
  await typing.done();

  // attached files send without words, so a running turn with files and no text shows Send too
  const files = await mount(createElement(PillComposer, props({ running: true, attached: true, ...handlers })));
  assert.ok(button(files.host, 'Send message'));
  assert.ok(button(files.host, STOP));
  await files.done();

  // a whitespace-only draft is not a message
  const blank = await mount(createElement(PillComposer, props({ running: true, draft: '   ', ...handlers })));
  assert.equal(button(blank.host, 'Send message'), null);
  await blank.done();
});

test('disabled states: Send, Stop beside Send and the lone Stop each go dead on their own flag', async () => {
  const off = await mount(createElement(PillComposer, props({ disabled: true })));
  assert.equal(button(off.host, 'Send message')!.disabled, true);
  await off.done();
  const on = await mount(createElement(PillComposer, props({ draft: 'x' })));
  assert.equal(button(on.host, 'Send message')!.disabled, false);
  await on.done();
  const held = await mount(createElement(PillComposer, props({ running: true, stopDisabled: true })));
  assert.equal(button(held.host, STOP)!.disabled, true);
  await held.done();
  const beside = await mount(createElement(PillComposer, props({ running: true, draft: 'x', stopDisabled: true })));
  assert.equal(button(beside.host, STOP)!.disabled, true);
  assert.equal(button(beside.host, 'Send message')!.disabled, false);
  await beside.done();
  const named = await mount(createElement(PillComposer, props({ draft: 'x', sendLabel: 'Start chat' })));
  assert.ok(button(named.host, 'Start chat'));
  assert.equal(button(named.host, 'Send message'), null);
  await named.done();
});

test('a tap on Send measures the pill for the rise before the send runs', async () => {
  const g = globalThis as any;
  g.__phoneWindowTop = 222;
  const order: string[] = [];
  const launches: { text: string; start: Promise<number | null> }[] = [];
  const stop = watchLaunch((l: any) => launches.push(l));
  const v = await mount(createElement(PillComposer, props({ draft: 'hi', send: () => order.push('send') })));
  try {
    await click('Send message');
    launchRise('hi');
    assert.deepEqual(order, ['send']);
    assert.equal(launches.length, 1);
    assert.equal(await launches[0].start, 222);
  } finally {
    stop();
    delete g.__phoneWindowTop;
    await v.done();
  }
});

test('the + opens Add to session, the mic opens and closes the voice area, and the tray sits inside the pill', async () => {
  const none = await mount(createElement(PillComposer, props()));
  assert.equal(button(none.host, 'Add to session'), null, 'without media there is no +');
  assert.equal(button(none.host, 'Dictate'), null, 'and no mic');
  await none.done();

  let added = 0;
  const v = await mount(
    createElement(
      PillComposer,
      props({
        menu: createElement('button', { 'aria-label': 'Menu item' }, 'Voice'),
        onAttach: () => added++,
        tray: createElement('span', { 'aria-label': 'Tray' }, 'tray'),
        above: createElement('span', { 'aria-label': 'Above' }, 'above'),
        bar: createElement('button', { 'aria-label': 'Model, Opus' }, 'Opus'),
        placeholder: 'What should change in the plan?',
        autoFocus: true,
      }),
    ),
  );
  assert.ok(v.host.querySelector('input[placeholder="What should change in the plan?"]'));
  assert.ok(v.host.querySelector('[aria-label="Tray"]'));
  assert.ok(v.host.querySelector('[aria-label="Above"]'));
  assert.ok(button(v.host, 'Model, Opus'));
  assert.ok(button(v.host, 'Minimize keyboard'));
  await click('Add to session');
  assert.equal(added, 1);
  assert.equal(menuShown(v.host, 'Menu item'), false, 'mounted but hidden');
  await click('Dictate');
  assert.equal(menuShown(v.host, 'Menu item'), true);
  assert.ok(button(v.host, 'Send message'), 'the mic sits beside send; it does not replace it');
  await click('Close dictation');
  assert.equal(menuShown(v.host, 'Menu item'), false);
  await v.done();

  const held = await mount(
    createElement(PillComposer, props({ menu: createElement('button', { 'aria-label': 'Menu item' }, 'Voice'), menuOpen: true })),
  );
  assert.equal(menuShown(held.host, 'Menu item'), true);
  assert.equal(button(held.host, 'Close dictation')!.disabled, true, 'it cannot be closed while a recording is going on');
  await held.done();
});

test('typing goes through setDraft, the focusKey remounts the field, and fieldProps reach the text field', async () => {
  const typed: string[] = [];
  const v = await mount(createElement(PillComposer, props({ draft: 'a', setDraft: (t: string) => typed.push(t), focusKey: 'one' })));
  const first = field(v.host);
  assert.equal(first.value, 'a');
  assert.equal(first.getAttribute('aria-label'), 'Message this chat');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(first, 'ab');
    first.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.deepEqual(typed, ['ab']);
  await v.render(createElement(PillComposer, props({ draft: 'a', focusKey: 'one' })));
  assert.equal(field(v.host), first, 'the same key keeps the field');
  await v.render(createElement(PillComposer, props({ draft: 'a', focusKey: 'two' })));
  assert.notEqual(field(v.host), first, 'a new key remounts the field');
  await v.done();

  // a screen that watches the caret takes the selection and the text itself
  const seen: unknown[] = [];
  const own: string[] = [];
  const watched = await mount(
    createElement(
      PillComposer,
      props({
        draft: 'hello',
        fieldProps: {
          selection: { start: 2, end: 2 },
          onSelectionChange: (e: unknown) => seen.push(e),
          onChangeText: (t: string) => own.push(t),
          style: { color: 'red' },
        },
      }),
    ),
  );
  const el = field(watched.host);
  assert.deepEqual(el.__selections.at(-1), { start: 2, end: 2 });
  el.__selectionChange({ nativeEvent: { selection: { start: 1, end: 1 } } });
  assert.equal(seen.length, 1);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'hello!');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.deepEqual(own, ['hello!'], 'fieldProps.onChangeText wins over setDraft, as in the classic composer');
  assert.ok(!(el.dataset.style ?? '').includes('red'), 'the pill owns the field’s look');
  await watched.done();

  assert.deepEqual(fieldPassthrough(undefined), {});
  assert.deepEqual(fieldPassthrough({ style: { color: 'red' }, selection: { start: 0, end: 0 } }), { selection: { start: 0, end: 0 } });
});

test('a floating pill rests on the bottom of its container and reports its height; a docked one does not', async () => {
  const heights: number[] = [];
  // the composer's own frame (`composer-v2`) always measures, for the room under a sent message; the pill inside it only when it reports its height
  const pillOf = (host: HTMLElement) => [...host.querySelectorAll('div:not([testid])')].find((d: any) => d.__onLayout) as any;
  const floating = await mount(createElement(PillComposer, props({ floating: true, onHeight: (h: number) => heights.push(h) })));
  const wrapper = JSON.parse((floating.host.firstElementChild as HTMLElement).dataset.style!);
  assert.deepEqual([wrapper.position, wrapper.left, wrapper.right, wrapper.bottom], ['absolute', 0, 0, 0]);
  await act(async () => pillOf(floating.host).__onLayout({ nativeEvent: { layout: { height: 112 } } }));
  await act(async () => pillOf(floating.host).__onLayout({ nativeEvent: { layout: { height: 140 } } }));
  assert.deepEqual(heights, [112, 140]);
  await floating.done();

  const docked = await mount(createElement(PillComposer, props({ onHeight: (h: number) => heights.push(h) })));
  assert.equal(pillOf(docked.host), undefined, 'a docked pill has nothing to report');
  const dockedStyle = JSON.parse((docked.host.firstElementChild as HTMLElement).dataset.style!);
  assert.equal(dockedStyle.position, undefined);
  await docked.done();

  const quiet = await mount(createElement(PillComposer, props({ floating: true })));
  assert.equal(pillOf(quiet.host), undefined, 'floating without a listener measures nothing');
  await quiet.done();
});

test('pillInset leaves room for the pill, the gap above it and the keyboard when the list runs under it', () => {
  assert.equal(pillInset(100), 100 + PILL_GAP);
  assert.equal(pillInset(100.2), 101 + PILL_GAP, 'a fraction rounds up so nothing hides');
  assert.equal(pillInset(100, 0), 100 + PILL_GAP);
  assert.equal(pillInset(100, 291.5), 100 + PILL_GAP + 292);
  assert.equal(pillInset(-5), PILL_GAP, 'a negative measure is nothing');
  assert.equal(pillInset(80, -20), 80 + PILL_GAP, 'a negative keyboard is nothing');
});

test('the shim draws the classic composer until the v2 UI is on, then the pill, with the same props', async () => {
  const classic = await mount(createElement(ShimComposer, props({ draft: 'x' })));
  assert.ok(button(classic.host, 'Send message'));
  assert.equal(JSON.parse((classic.host.firstElementChild as HTMLElement).dataset.style!).position, undefined);
  await classic.done();
  assert.equal(typeof ClassicComposer, 'function');

  phone.set('v2');
  try {
    const calls: string[] = [];
    const v2 = await mount(createElement(ShimComposer, props({ draft: 'x', send: () => calls.push('send'), floating: true })));
    await click('Send message');
    assert.deepEqual(calls, ['send']);
    assert.equal(JSON.parse((v2.host.firstElementChild as HTMLElement).dataset.style!).position, 'absolute');
    await v2.done();
  } finally {
    phone.set('classic');
  }
});

test('the copied message box: a sending Send shows busy and cannot be pressed, and a bare box draws its focus ring', async () => {
  const sent: string[] = [];
  const sending = await mount(
    createElement(MessageBox, { value: 'x', onChangeText: () => {}, onSend: () => sent.push('s'), sending: true }),
  );
  const send = button(sending.host, 'Send')!;
  assert.equal(send.disabled, true);
  assert.ok(sending.host.querySelector('[role="progressbar"]'));
  await sending.done();

  const idle = await mount(createElement(MessageBox, { value: 'x', onChangeText: () => {}, onSend: () => sent.push('s') }));
  await click('Send');
  assert.deepEqual(sent, ['s']);
  await idle.done();

  // any one control row slot makes it a chat box with an action row
  const trailing = await mount(
    createElement(MessageBox, {
      value: 'x',
      onChangeText: () => {},
      multiline: false,
      trailing: createElement('span', { 'aria-label': 'End' }, 'end'),
    }),
  );
  assert.ok(trailing.host.querySelector('[aria-label="End"]'));
  await trailing.done();

  // the one-row pill form keeps its controls beside the text
  const inline = await mount(createElement(MessageBox, { value: 'x', onChangeText: () => {}, inline: true, onSend: () => {} }));
  assert.ok(button(inline.host, 'Send'));
  await inline.done();

  // a screen that owns the field's ref hands it in
  const own: { current: unknown } = { current: null };
  const owned = await mount(createElement(MessageBox, { value: 'x', onChangeText: () => {}, inputRef: own }));
  assert.equal(field(owned.host).value, 'x');
  await owned.done();

  const bare = await mount(
    createElement(MessageBox, { value: '', onChangeText: () => {}, monospace: true, inline: true, editable: false }),
  );
  assert.equal(button(bare.host, 'Send'), null, 'no actions, no Send');
  await bare.done();

  // the focus hook marks focus and still calls the caller's own handlers
  const log: string[] = [];
  let focus: any;
  function Probe() {
    focus = useInputFocus({ onFocus: () => log.push('focus'), onBlur: () => log.push('blur') });
    return null;
  }
  const probe = await mount(createElement(Probe));
  assert.equal(focus.focused, false);
  await act(async () => focus.onFocus({}));
  assert.equal(focus.focused, true);
  await act(async () => focus.onBlur({}));
  assert.equal(focus.focused, false);
  assert.deepEqual(log, ['focus', 'blur']);
  await probe.done();

  // the bare box rings its edge while it has focus, and the box with controls does not redraw
  const edgeOf = (host: HTMLElement) => JSON.parse((host.firstElementChild as HTMLElement).dataset.style!);
  const focusLog: string[] = [];
  const ringed = await mount(
    createElement(MessageBox, {
      value: '',
      onChangeText: () => {},
      onFocus: () => focusLog.push('in'),
      onBlur: () => focusLog.push('out'),
    }),
  );
  assert.equal(edgeOf(ringed.host).outlineWidth, undefined);
  await act(async () => field(ringed.host).focus());
  assert.equal(edgeOf(ringed.host).outlineWidth, 1);
  await act(async () => field(ringed.host).blur());
  assert.equal(edgeOf(ringed.host).outlineWidth, undefined);
  assert.deepEqual(focusLog, ['in', 'out']);
  await ringed.done();
  const withControls = await mount(
    createElement(MessageBox, { value: '', onChangeText: () => {}, onSend: () => {}, onFocus: () => focusLog.push('in2') }),
  );
  await act(async () => field(withControls.host).focus());
  assert.equal(edgeOf(withControls.host).outlineWidth, undefined);
  assert.equal(focusLog.at(-1), 'in2');
  await withControls.done();
});

test('the menu size rules reserve the menu, keep one result beside the field and never starve the field', () => {
  assert.equal(composerMenuReservation(null, 800, 100), 0);
  const roomy = { content: 200, chrome: 30, firstGroup: 120 };
  assert.equal(composerMenuReservation(roomy, 800, 100), 230);
  const tall = { content: 900, chrome: 30, firstGroup: 120 };
  assert.equal(composerMenuReservation(tall, 800, 100), COMPOSER_MENU_MAX_HEIGHT + 30, 'capped at the menu maximum');
  assert.equal(composerMenuReservation(tall, 400, 100), 400 - 100 - MESSAGE_MIN_HEIGHT, 'shrunk to what the screen has left');
  assert.equal(
    composerMenuReservation(tall, 200, 100),
    COMPOSER_MENU_MAX_HEIGHT + 30,
    'one result cannot fit: scroll the whole interaction',
  );
  assert.equal(composerFieldAllowance(800, 100, 230), 470);
  assert.equal(composerFieldAllowance(800, 100, 900), MESSAGE_MIN_HEIGHT);
});

test('the pill tells the frame how much taller than at rest it is, and a tapped Stop shows beside Send as busy', async () => {
  const growth = { extra: -1 };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = (over: Record<string, unknown>) =>
    act(async () =>
      root.render(createElement(ComposerGrowthContext.Provider, { value: growth }, createElement(PillComposer, props(over)))),
    );
  const layout = (height: number) =>
    act(async () => (host.querySelector('[testid="composer-v2"]') as any).__onLayout({ nativeEvent: { layout: { height } } }));
  await show({});
  await layout(110);
  await show({ draft: 'one\ntwo', running: true, stopping: true });
  await layout(150);
  assert.equal(growth.extra, 40);
  assert.equal((host.querySelector('button[aria-label="Stopping…"]') as HTMLButtonElement).disabled, true);
  await act(async () => root.unmount());
  assert.equal(growth.extra, 0);
  host.remove();
});

test('a composer that was never at rest reports no growth', async () => {
  const growth = { extra: -1 };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(createElement(ComposerGrowthContext.Provider, { value: growth }, createElement(PillComposer, props({ draft: 'typed' })))),
  );
  await act(async () => (host.querySelector('[testid="composer-v2"]') as any).__onLayout({ nativeEvent: { layout: { height: 150 } } }));
  assert.equal(growth.extra, 0);
  await act(async () => root.unmount());
  host.remove();
});
