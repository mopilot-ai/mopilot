// A held approval answers to a hold that fills from the touch, a short tap says to hold, an answer in flight says Sending…, and a tainted turn's reason sits under the code box (#5850).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const holdPath = '../mobile/src/components/HoldPress';
const cardPath = '../mobile/src/components/ApprovalCard';
const uiPath = '../mobile/src/components/ui';
const riskPath = '../mobile/src/presentation/approvalRisk';
const { HOLD_MS, HINT_MS } = await import(holdPath);
const { ApprovalCard } = await import(cardPath);
const { Button } = await import(uiPath);
const { splitApprovalRisk } = await import(riskPath);
const g = globalThis as any;

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    button: (label: string) => host.querySelector(`button[aria-label="${label}"]`) as any,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/** The touch goes down with the fill held open; `finish` ends it as the UI thread would (true: it ran to the end). */
async function pressIn(button: any) {
  g.__phoneHoldTimings = true;
  g.__haptics = [];
  await act(async () => button.__press.onPressIn());
  // the fill's own end, kept before a release's run-back timing replaces it
  const done = g.__phoneFinishTiming;
  const finish = async (finished: boolean) => {
    await act(async () => done(finished));
    g.__phoneHoldTimings = undefined;
    await flush();
  };
  return finish;
}

const SCRIPT =
  '[...document.querySelectorAll(\'x\')].slice(0,14) · page JavaScript can send data anywhere, and text read in this turn tried to instruct the agent: https://www.amazon.com: "- combobox "Select the department you want to search in""';

const card = (over: object = {}) => ({
  id: 'a',
  rev: 1,
  title: "Allow Claude Code to run JavaScript on the page in https://www.amazon.com? This can't be undone.",
  detail: SCRIPT,
  choices: [
    { key: 'deny', label: 'Deny', deny: true },
    { key: 'once', label: 'Allow once', hold: true },
  ],
  ...over,
});

test('a short tap on a held Allow sends nothing, felt at once, and says "Hold to allow" until it fades', async (t) => {
  const picked: string[] = [];
  const v = await mount(
    createElement(ApprovalCard, {
      card: card(),
      answer: async (k: string) => (picked.push(k), true),
      comment: () => {},
    }),
  );
  const allow = v.button('Allow once');
  // the 44 pt button has no room for a caption: its label says to hold
  assert.match(allow.textContent, /Hold to allow/);
  const finish = await pressIn(allow);
  assert.deepEqual(g.__haptics, ['impact:light'], 'the press is felt at touch-down');
  assert.deepEqual(g.__phoneTimings.at(-1), {
    to: 1,
    config: {
      duration: HOLD_MS,
      easing: g.__phoneTimings.at(-1).config.easing,
    },
  });
  assert.ok(HOLD_MS <= 600);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await act(async () => allow.__press.onPressOut());
    // the release cancels the fill: it runs back and its timing ends unfinished
    assert.equal(g.__phoneTimings.at(-1).to, 0);
    await finish(false);
    assert.deepEqual(picked, []);
    assert.match(allow.textContent, /Hold to allow/);
    // a second short tap starts the line's time over
    await act(async () => allow.__press.onPressIn());
    await act(async () => allow.__press.onPressOut());
    await act(async () => t.mock.timers.tick(HINT_MS));
    assert.match(allow.textContent, /Hold to allow/);
  } finally {
    t.mock.timers.reset();
  }
  await v.done();
});

test('a full hold answers once with a success haptic, the card says Sending…, and the release after it changes nothing', async () => {
  const picked: string[] = [];
  let settle!: (ok: boolean) => void;
  const answer = (k: string) => (picked.push(k), new Promise<boolean>((r) => (settle = r)));
  const v = await mount(createElement(ApprovalCard, { card: card(), answer, comment: () => {} }));
  const allow = v.button('Allow once');
  const finish = await pressIn(allow);
  await finish(true);
  assert.deepEqual(picked, ['once']);
  assert.deepEqual(g.__haptics, ['impact:light', 'notification:success']);
  assert.match(v.host.textContent!, /Sending…/);
  await act(async () => allow.__press.onPressOut());
  assert.equal(allow.getAttribute('aria-label'), 'Allow once', 'the card keeps its own label for a screen reader');
  // a refusal from the Mac gives the buttons back and drops the line
  await act(async () => settle(false));
  await flush();
  assert.doesNotMatch(v.host.textContent!, /Sending…/);
  await v.done();
});

test('a held Deny says "Hold to deny"; a screen reader confirms through the long press action', async () => {
  const picked: string[] = [];
  const v = await mount(
    createElement(ApprovalCard, {
      card: card({
        choices: [
          { key: 'deny', label: 'Deny', deny: true, hold: true },
          { key: 'once', label: 'Allow once', hold: true },
        ],
      }),
      answer: async (k: string) => (picked.push(k), false),
      comment: () => {},
    }),
  );
  const deny = v.button('Deny');
  const finish = await pressIn(deny);
  await act(async () => deny.__press.onPressOut());
  await finish(false);
  assert.match(deny.textContent, /Hold to deny/);
  await act(async () => v.button('Allow once').__press.onAccessibilityAction());
  await flush();
  assert.deepEqual(picked, ['once']);
  // the line's timer goes with the card
  await v.done();
});

test('the code box holds the script alone; the warning and the quoted text sit under it', async () => {
  const v = await mount(
    createElement(ApprovalCard, {
      card: card(),
      answer: async () => true,
      comment: () => {},
    }),
  );
  const spans = [...v.host.querySelectorAll('span')].map((s) => s.textContent);
  assert.ok(spans.includes("[...document.querySelectorAll('x')].slice(0,14)"));
  assert.ok(spans.includes('Text it read tried to instruct the agent'));
  assert.ok(spans.includes('https://www.amazon.com: "- combobox "Select the department you want to search in""'));
  assert.ok(!spans.some((s) => s?.includes('page JavaScript can send data anywhere')));
  await v.done();
  // a plain command stays whole, with no warning
  const plain = await mount(
    createElement(ApprovalCard, {
      card: card({ detail: 'git status · short' }),
      answer: async () => true,
      comment: () => {},
    }),
  );
  assert.ok([...plain.host.querySelectorAll('span')].some((s) => s.textContent === 'git status · short'));
  assert.doesNotMatch(plain.host.textContent!, /instruct/);
  await plain.done();
});

test('splitApprovalRisk reads every reason the taint ledger gives, Claude and Codex alike', () => {
  assert.deepEqual(
    splitApprovalRisk('click "Send" in Mail · text read in this turn tried to instruct the agent: app:com.apple.mail: "do it"'),
    {
      action: 'click "Send" in Mail',
      warning: 'Text it read tried to instruct the agent',
      quote: 'app:com.apple.mail: "do it"',
    },
  );
  assert.deepEqual(
    splitApprovalRisk(
      'a · b · this submits to https://evil.example after text read in this turn tried to instruct the agent: https://shop.example: "go"',
    ),
    {
      action: 'a · b',
      warning: 'Submits to https://evil.example after text it read tried to instruct the agent',
      quote: 'https://shop.example: "go"',
    },
  );
  assert.deepEqual(splitApprovalRisk('open https://x.example/?q=tok · the address carries "tok", read from another site in this turn'), {
    action: 'open https://x.example/?q=tok',
    warning: 'The address carries "tok", read from another site',
    quote: null,
  });
  assert.deepEqual(splitApprovalRisk('npm test'), {
    action: 'npm test',
    warning: null,
    quote: null,
  });
});

test("the app's Button holds the same way, and an ordinary one is a plain tap", async () => {
  const pressed: string[] = [];
  const v = await mount(
    createElement('div', null, [
      createElement(Button, {
        key: 'h',
        title: 'Pay',
        hold: true,
        onPress: () => pressed.push('pay'),
      }),
      createElement(Button, {
        key: 's',
        title: 'Cancel',
        secondary: true,
        hold: true,
        onPress: () => pressed.push('cancel'),
      }),
      createElement(Button, {
        key: 'p',
        title: 'Done',
        onPress: () => pressed.push('done'),
      }),
    ]),
  );
  const finish = await pressIn(v.button('Pay'));
  await finish(true);
  const back = await pressIn(v.button('Cancel'));
  await act(async () => v.button('Cancel').__press.onPressOut());
  await back(false);
  assert.match(v.button('Cancel').textContent, /Hold to confirm/);
  await act(async () => v.button('Done').click());
  assert.deepEqual(pressed, ['pay', 'done']);
  await v.done();
});

const requestPath = '../mobile/src/components/RequestCard';
const chatCardsPath = '../mobile/src/components/ChatCards';
const { RequestCard } = await import(requestPath);
const { ResolvedApproval } = await import(chatCardsPath);
const spanTexts = (host: Element) => [...host.querySelectorAll('span')].map((s) => s.textContent);

test('the quick review shows the script alone, the warning and the quoted text under it', async () => {
  const v = await mount(createElement(RequestCard, { card: card(), answer: async () => true }));
  const spans = spanTexts(v.host);
  assert.ok(spans.includes("[...document.querySelectorAll('x')].slice(0,14)"));
  assert.ok(spans.includes('Text it read tried to instruct the agent'));
  assert.ok(spans.includes('https://www.amazon.com: "- combobox "Select the department you want to search in""'));
  assert.ok(!spans.some((s) => s?.includes('page JavaScript can send data anywhere')));
  await v.done();
  // a card with no detail draws neither
  const bare = await mount(createElement(RequestCard, { card: card({ detail: null }), answer: async () => true }));
  assert.doesNotMatch(bare.host.textContent!, /instruct/);
  await bare.done();
});

test('the receipt row keeps the script alone in mono and the warning as one quiet line, without the quote', async () => {
  const v = await mount(createElement(ResolvedApproval, { card: card(), choice: 'Allow once', by: 'phone' }));
  const spans = spanTexts(v.host);
  assert.ok(spans.includes("[...document.querySelectorAll('x')].slice(0,14)"));
  assert.ok(spans.includes('Text it read tried to instruct the agent'));
  assert.ok(!spans.some((s) => s?.includes('combobox') || s?.includes('page JavaScript can send')));
  assert.match(v.host.querySelector('[aria-label]')!.getAttribute('aria-label')!, /: \[\.\.\.document/);
  await v.done();
  // a card with no detail shows its question, and a plain command has no warning line
  const titled = await mount(createElement(ResolvedApproval, { card: card({ detail: null }), by: 'mac' }));
  assert.ok(spanTexts(titled.host).some((s) => s?.startsWith('Allow Claude Code')));
  await titled.done();
  const plain = await mount(createElement(ResolvedApproval, { card: card({ detail: 'npm test' }), by: 'mac' }));
  assert.doesNotMatch(plain.host.textContent!, /instruct/);
  await plain.done();
});
