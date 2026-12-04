// Real ACP form cards preserve drafts and native values, and expose explicit submit/decline/cancel with safe IPC recovery.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { parseAcpForm } from '../shared/acpForm.mjs';
import { installNativeStub } from './support/ports/native.ts';
let questions: any[] = [];
const sent: any[] = [];
let answer: any = async () => ({ status: 'written' });
let snapshot: any = async () => ({ questions });
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    flushSessionPatches: () => {},
    useSession: () => ({ questions }),
    useSessionField: (id: any, pick: any) => pick(((() => ({ questions })) as (id: any) => any)(id)),
  },
});
installNativeStub({
  session: {
    answerQuestion: (...a: any[]) => {
      sent.push(a);
      return answer(...a);
    },
    snapshot: (...a: any[]) => snapshot(...a),
  },
});
const { AcpQuestions, AcpFormCard } = await import('../src/components/thread/AcpQuestions.tsx');
await import('../src/store/session/sessionState.ts');
await import('../src/lib/native/session.ts');
let serial = 0;
const roots: any[] = [];
const form = (properties: any, required: string[] = []) => parseAcpForm({ type: 'object', properties, required });
function question(properties: any, required: string[] = [], extra: any = {}) {
  return {
    id: `q${++serial}`,
    kind: 'question',
    status: 'pending',
    harness: 'Kimi',
    message: 'Choose carefully',
    toolCallId: 'tool',
    form: form(properties, required),
    error: null,
    ...extra,
  };
}
async function render(q: any, readOnly = false) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(h(AcpFormCard, { question: q, threadId: 'chat', readOnly })));
  return { el, root };
}
const click = async (el: Element, text: string) =>
  act(async () => {
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement).click();
  });
const radio = (el: Element, label: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('[role=radio]')).find(
    (b) => b.querySelector('.question-option-label')?.textContent === label,
  )!;
const pickRadio = async (el: Element, label: string) =>
  act(async () => {
    radio(el, label).click();
  });
const disabledFooterButtons = (el: Element) => el.querySelectorAll('.acp-form-foot button:disabled').length;
async function input(el: any, value: string) {
  await act(async () => {
    const prototype = el instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new window.Event(el instanceof window.HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
  sent.length = 0;
  answer = async () => ({ status: 'written' });
  snapshot = async () => ({ questions });
  questions = [];
});

test('opaque titled choice is reviewed before explicit submit, including an empty choice value', async () => {
  const q = question(
    {
      choice: {
        type: 'string',
        oneOf: [
          { const: '', title: 'Empty' },
          { const: 'opaque', title: 'Friendly', description: 'Keep it' },
        ],
        default: 'opaque',
      },
    },
    ['choice'],
  );
  const { el } = await render(q);
  assert.equal(sent.length, 0);
  assert.equal(radio(el, 'Friendly').getAttribute('aria-checked'), 'true');
  assert.equal(radio(el, 'Empty').getAttribute('aria-checked'), 'false');
  assert.match(radio(el, 'Friendly').textContent!, /Keep it/);
  assert.equal(el.querySelector('[role=radiogroup]')?.getAttribute('aria-required'), 'true');
  assert.match(el.querySelector('.acp-form-tool')?.textContent ?? '', /^Tool: tool$/, 'the tool id keeps its label, not just a title');
  // Only the selected radio is in the tab order, so Tab enters the group once.
  assert.equal(radio(el, 'Friendly').tabIndex, 0);
  assert.equal(radio(el, 'Empty').tabIndex, -1);
  // Re-clicking an already-selected required choice keeps it selected rather than unsetting.
  await pickRadio(el, 'Friendly');
  assert.equal(radio(el, 'Friendly').getAttribute('aria-checked'), 'true');
  await pickRadio(el, 'Empty');
  assert.equal(radio(el, 'Empty').getAttribute('aria-checked'), 'true');
  assert.equal(sent.length, 0);
  await click(el, 'Submit');
  assert.deepEqual(sent[0].slice(0, 2), ['chat', q.id]);
  assert.equal(sent[0][2].content.choice, '');
  // an answered question leaves at once, as the app's question card does
  assert.equal(el.querySelector('.acp-form-card'), null);
});

test('free text, numeric zero, optional empty number, explicit false and multi-select remain typed', async () => {
  const q = question(
    {
      text: { type: 'string', description: 'Literal', minLength: 1 },
      number: { type: 'number' },
      optional: { type: 'integer' },
      flag: { type: 'boolean' },
      many: {
        type: 'array',
        description: 'Choose two',
        items: {
          anyOf: [
            { const: 'a', title: 'First', description: 'Alpha' },
            { const: 'b', title: 'Second' },
          ],
        },
        minItems: 1,
      },
    },
    ['text', 'number', 'flag', 'many'],
  );
  const { el } = await render(q);
  const inputs = el.querySelectorAll('input[type=text]');
  await input(inputs[0], ' literal ');
  await input(inputs[1], '0');
  await input(inputs[2], '');
  await pickRadio(el, 'No');
  await act(async () => {
    (el.querySelectorAll('input[type=checkbox]')[0] as HTMLInputElement).click();
  });
  await act(async () => {
    (el.querySelectorAll('input[type=checkbox]')[1] as HTMLInputElement).click();
  });
  await act(async () => {
    (el.querySelectorAll('input[type=checkbox]')[0] as HTMLInputElement).click();
  });
  await click(el, 'Submit');
  assert.deepEqual({ ...sent[0][2].content }, { text: ' literal ', number: 0, flag: false, many: ['b'] });
});

test('validation preserves input, required boolean remains unset until selected, and defaults do not auto-submit', async () => {
  const q = question({ text: { type: 'string', default: 'keep' }, flag: { type: 'boolean' }, number: { type: 'integer' } }, [
    'flag',
    'number',
  ]);
  const { el } = await render(q);
  assert.equal(radio(el, 'Yes').getAttribute('aria-checked'), 'false');
  assert.equal(radio(el, 'No').getAttribute('aria-checked'), 'false');
  await click(el, 'Submit');
  assert.equal(sent.length, 0);
  assert.match(el.textContent!, /Check the required/);
  await pickRadio(el, 'Yes');
  await input(el.querySelectorAll('input')[1], 'NaN');
  await click(el, 'Submit');
  assert.equal(sent.length, 0);
  await input(el.querySelectorAll('input')[1], '3');
  await pickRadio(el, 'Yes');
  assert.equal(radio(el, 'Yes').getAttribute('aria-checked'), 'false');
  await click(el, 'Submit');
  assert.equal(sent.length, 0);
  await pickRadio(el, 'Yes');
  await click(el, 'Submit');
  assert.equal(sent[0][2].content.flag, true);
  assert.equal(sent[0][2].content.number, 3);
});

test('cancel and decline are distinct and do not require answering required fields', async () => {
  for (const label of ['Cancel', 'Decline']) {
    const q = question({ x: { type: 'string' }, number: { type: 'number' } }, ['x']);
    const { el } = await render(q);
    await input(el.querySelectorAll('input')[1], 'not a number');
    await click(el, label);
    assert.deepEqual(sent.at(-1)[2], { action: label.toLowerCase() });
  }
});

test('duplicate synchronous clicks write once and a known-pending error keeps the draft retryable', async () => {
  let finish: any;
  answer = () => new Promise((r) => (finish = r));
  const q = question({ x: { type: 'string' } });
  const { el } = await render(q);
  await input(el.querySelector('input'), 'keep me');
  await act(async () => {
    const button = el.querySelectorAll('button')[2];
    button.click();
    button.click();
  });
  assert.equal(sent.length, 1);
  assert.match(el.textContent!, /Sending/);
  await act(async () => finish({ status: 'pending', error: 'Try again' }));
  assert.match(el.textContent!, /Try again/);
  assert.equal((el.querySelector('input') as HTMLInputElement).value, 'keep me');
  answer = async () => ({ status: 'written' });
  await click(el, 'Submit');
  assert.equal(sent.length, 2);
});

test('IPC rejection consults authoritative state before retry; missing or unreadable ownership is terminal', async () => {
  for (const recovery of ['pending', 'written', 'missing', 'unreadable']) {
    answer = async () => {
      throw new Error('IPC');
    };
    const q = question({ x: { type: 'string' } });
    const { el } = await render(q);
    await input(el.querySelector('input'), 'draft');
    snapshot = async () => {
      if (recovery === 'unreadable') throw new Error('offline');
      return recovery === 'missing' ? null : { questions: [{ ...q, status: recovery }] };
    };
    await click(el, 'Submit');
    // the authoritative state says the answer went: the card leaves
    if (recovery === 'written' && !el.querySelector('.acp-form-card')) continue;
    assert.equal((el.querySelector('input') as HTMLInputElement).value, 'draft');
    assert.equal(el.querySelectorAll('button:disabled').length, recovery === 'pending' ? 0 : 3);
    if (recovery === 'unreadable') assert.match(el.textContent!, /could not be confirmed/);
  }
});

test('remount restores this request draft; replacement IDs and read-only/terminal views cannot answer', async () => {
  const q = question({ x: { type: 'string' } });
  const first = await render(q);
  await input(first.el.querySelector('input'), 'retained');
  await act(async () => first.root.unmount());
  roots.splice(roots.indexOf(first.root), 1);
  const second = await render(q);
  assert.equal((second.el.querySelector('input') as HTMLInputElement).value, 'retained');
  const replacement = question({ x: { type: 'string' } });
  const next = await render(replacement);
  assert.equal((next.el.querySelector('input') as HTMLInputElement).value, '');
  // a withdrawn question with a cause stays to say why; an answered or withdrawn one leaves, as the question card does
  const closed = { status: 'cancelled', error: 'Connection closed.' };
  for (const extra of [{ status: 'retired' }, { status: 'failed', error: 'Disconnected' }, closed]) {
    const r = await render({ ...q, ...extra });
    assert.equal(disabledFooterButtons(r.el), 3);
  }
  assert.match(
    (await render({ ...q, ...closed })).el.textContent!,
    /Connection closed\..*no longer available|no longer available.*Connection closed\./s,
  );
  for (const status of ['written', 'answered', 'cancelled'])
    assert.equal((await render({ ...q, status })).el.querySelector('.acp-form-card'), null, status);
  const read = await render(q, true);
  await click(read.el, 'Submit');
  assert.equal(sent.length, 0);
  assert.match(read.el.textContent!, /main chat/);
});

test('late response on an unmounted card cannot change the replacement card and question list preserves independent requests', async () => {
  let finish: any;
  answer = () => new Promise((r) => (finish = r));
  const q = question({ x: { type: 'string', default: 'a' } });
  const { el, root } = await render(q);
  await click(el, 'Submit');
  const replacement = question({ x: { type: 'string', default: 'b' } }, [], { toolCallId: null });
  await act(async () => root.render(h(AcpFormCard, { key: replacement.id, question: replacement, threadId: 'chat', readOnly: false })));
  await act(async () => finish({ status: 'failed', error: 'old failure' }));
  assert.doesNotMatch(el.textContent!, /old failure/);
  assert.equal((el.querySelector('input') as HTMLInputElement).value, 'b');
  questions = [q, replacement];
  await act(async () => root.render(h(AcpQuestions, { threadId: 'chat', readOnly: false })));
  assert.equal(el.querySelectorAll('section').length, 2);
});

test('numeric drafts reject precision loss, preserve decimal values, and optional choice can be unset', async () => {
  const q = question({ n: { type: 'number', default: 0.5 }, integer: { type: 'integer' }, choice: { type: 'string', enum: ['a'] } });
  const { el } = await render(q);
  const inputs = el.querySelectorAll('input');
  await input(inputs[1], '9007199254740991.1');
  await click(el, 'Submit');
  assert.equal(sent.length, 0);
  await input(inputs[1], '');
  await input(inputs[0], '0.12345678901234567');
  await click(el, 'Submit');
  assert.equal(sent.length, 0);
  await input(inputs[0], '0.125');
  await pickRadio(el, 'a');
  await pickRadio(el, 'a');
  await click(el, 'Submit');
  assert.deepEqual({ ...sent[0][2].content }, { n: 0.125 });
  const def = await render(question({ n: { type: 'number', default: 0.5 } }));
  await click(def.el, 'Submit');
  assert.equal(sent.at(-1)[2].content.n, 0.5);
});

test('the explicitly bounded per-window draft cache retains recent edits without ever submitting them', async () => {
  const first = question({ x: { type: 'string' } });
  const { el, root } = await render(first);
  await input(el.querySelector('input'), 'old');
  for (let i = 0; i < 129; i++) {
    const q = question({ x: { type: 'string' } });
    await act(async () => root.render(h(AcpFormCard, { key: q.id, question: q, threadId: 'chat', readOnly: false })));
    await input(el.querySelector('input'), `draft-${i}`);
  }
  assert.equal(sent.length, 0);
  await act(async () => root.render(h(AcpFormCard, { key: first.id, question: first, threadId: 'chat', readOnly: false })));
  assert.equal((el.querySelector('input') as HTMLInputElement).value, '');
});

test('numeric drafts reject underflow and subnormal rounding, retain input, and still allow cancellation', async () => {
  for (const raw of ['1e-400', '-1e-400', '2e-324', '3e-324', '-3e-324', '1.2345e-320', '1e400']) {
    const q = question({ n: { type: 'number' } }, ['n']);
    const { el } = await render(q);
    await input(el.querySelector('input'), raw);
    const before = sent.length;
    await click(el, 'Submit');
    assert.equal(sent.length, before, `wrong native answer for ${raw}: ${JSON.stringify(sent.at(-1)?.[2])}`);
    assert.equal((el.querySelector('input') as HTMLInputElement).value, raw);
    await click(el, 'Cancel');
    assert.deepEqual(sent.at(-1)[2], { action: 'cancel' });
  }
  for (const [raw, expected] of [
    ['0e-400', 0],
    ['-0.000e+999999999999999999999', 0],
    ['5e-324', 5e-324],
    ['-5e-324', -5e-324],
    ['1e-323', 1e-323],
    ['0.0000001', 1e-7],
    ['1.2500e+2', 125],
  ] as const) {
    const { el } = await render(question({ n: { type: 'number' } }, ['n']));
    await input(el.querySelector('input'), raw);
    await click(el, 'Submit');
    assert.equal(sent.at(-1)[2].action, 'accept');
    assert.equal(sent.at(-1)[2].content.n === expected, true);
  }
});

test('exact equivalent decimal spellings and integral exponents retain their numeric meaning', async () => {
  for (const [raw, expected, type] of [
    ['1.0000000000000000', 1, 'number'],
    ['10.00000000000000E-1', 1, 'number'],
    ['9007199254740991.00000', Number.MAX_SAFE_INTEGER, 'number'],
    ['1e0', 1, 'integer'],
    ['1.000', 1, 'integer'],
  ] as const) {
    const { el } = await render(question({ n: { type } }, ['n']));
    await input(el.querySelector('input'), raw);
    const before = sent.length;
    await click(el, 'Submit');
    assert.equal(sent.length, before + 1, raw);
    assert.equal(sent.at(-1)[2].content.n, expected);
  }
});

test('supported numeric defaults can be submitted unchanged without a narrower renderer precision limit', async () => {
  const expected = 0.1234567890123456;
  const { el } = await render(question({ n: { type: 'number', default: expected } }, ['n']));
  await click(el, 'Submit');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][2].content.n, expected);
});

test('single-field raw key promotes its description cleanly, omits duplicate heading copy and hides draft-cache boilerplate', async () => {
  const prompt = 'Allow OpenCode to search the web for up-to-date information?';
  const q = question(
    {
      choice: {
        type: 'string',
        description: prompt,
        oneOf: [
          { const: 'allow', title: 'Allow search via Exa, Firecrawl, Parallel, Tavily, TinyFish' },
          { const: 'deny', title: 'Do not allow' },
        ],
        default: 'allow',
      },
    },
    ['choice'],
    { harness: 'opencode', message: 'Web Search', toolCallId: null },
  );
  const { el } = await render(q);
  assert.equal(el.querySelector('.approval-message')?.textContent, 'Web Search');
  assert.equal(el.querySelector('.acp-field-label'), null, 'raw key "choice *" is not shown when description carries the prompt');
  assert.equal(el.querySelector('.acp-field-prompt')?.textContent, `${prompt}*`);
  assert.equal(el.querySelector('.acp-field-req')?.getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(el.textContent!, /Drafts stay in this window/);
  assert.equal(el.querySelector('select'), null, 'small choice list renders direct radio tiles instead of a native select');

  // When the single field description repeats the card heading verbatim, it is not duplicated while keeping an accessible name.
  const dup = await render(
    question({ choice: { type: 'string', description: 'Same prompt', enum: ['one', 'two'] } }, ['choice'], { message: 'Same prompt' }),
  );
  assert.equal(dup.el.querySelector('.acp-field-prompt'), null);
  const headingId = dup.el.querySelector('.approval-message')?.id;
  assert.ok(headingId);
  assert.equal(dup.el.querySelector('.approval-message')?.textContent, 'Same prompt *');
  assert.equal(dup.el.querySelectorAll('.acp-field-req').length, 1, 'requiredness shows once, on the heading');
  assert.equal(dup.el.querySelector('[role=radiogroup]')?.getAttribute('aria-labelledby'), headingId);

  // Duplicate heading on a text input keeps aria-label, and an empty message omits the heading element.
  const dupText = await render(question({ note: { type: 'string', description: 'Explain why' } }, [], { message: 'Explain why' }));
  assert.equal(dupText.el.querySelector('input')?.getAttribute('aria-label'), 'Explain why');
  assert.equal(dupText.el.querySelector('.approval-message')?.textContent, 'Explain why', 'an optional duplicate heading has no marker');
  // A named (non-raw-key) field keeps its own header, so the heading gets no marker either.
  const titled = await render(question({ note: { type: 'string', title: 'Note!', description: 'Why?' } }, ['note'], { message: 'Why?' }));
  assert.equal(titled.el.querySelector('.approval-message')?.textContent, 'Why?');
  const emptyHeading = await render(question({ note: { type: 'string', description: 'Add a note' } }, [], { message: '   ' }));
  assert.equal(emptyHeading.el.querySelector('.approval-message'), null);
  assert.equal(emptyHeading.el.querySelector('.acp-field-prompt')?.textContent, 'Add a note');
  // A remote Host view is not shape-checked here: a missing message must not throw.
  const noMessage = await render(question({ note: { type: 'string' } }, [], { message: undefined as unknown as string }));
  assert.equal(noMessage.el.querySelector('.approval-message'), null);

  // Single-field multi-select array with raw key promotes its description as the fieldset legend,
  // or binds aria-labelledby to the card heading when the description duplicates the heading.
  const singleArray = await render(
    question({ scopes: { type: 'array', description: 'Pick scopes', items: { enum: ['read', 'write'] } } }, ['scopes']),
  );
  assert.equal(singleArray.el.querySelector('legend.acp-field-prompt')?.textContent, 'Pick scopes*');
  assert.equal(
    singleArray.el.querySelector('fieldset')?.getAttribute('aria-required'),
    null,
    'requiredness belongs on the checkboxes, not the group role',
  );
  assert.equal(singleArray.el.querySelector('input[type=checkbox]')?.getAttribute('aria-required'), 'true');
  const optionalArray = await render(question({ notes: { type: 'array', description: 'Pick notes', items: { enum: ['a', 'b'] } } }, []));
  assert.equal(optionalArray.el.querySelector('fieldset')?.getAttribute('aria-required'), null);
  assert.equal(optionalArray.el.querySelector('input[type=checkbox]')?.getAttribute('aria-required'), null);
  assert.equal(optionalArray.el.querySelector('legend.acp-field-prompt')?.textContent, 'Pick notes');
  const dupArray = await render(
    question({ scopes: { type: 'array', description: 'Pick scopes', items: { enum: ['read', 'write'] } } }, ['scopes'], {
      message: 'Pick scopes',
    }),
  );
  assert.equal(dupArray.el.querySelector('legend'), null);
  assert.equal(dupArray.el.querySelector('.approval-message')?.textContent, 'Pick scopes *');
  assert.equal(dupArray.el.querySelector('fieldset')?.getAttribute('aria-labelledby'), dupArray.el.querySelector('.approval-message')?.id);
});

test('radio groups support arrow-key selection and focus movement while honoring disabled state', async () => {
  const key = async (el: Element, k: string) =>
    act(async () => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    });
  const q = question({ pick: { type: 'string', enum: ['one', 'two', 'three'] } }, ['pick']);
  const { el } = await render(q);
  const group = el.querySelector('[role=radiogroup]')!;
  // Ignored keys do nothing.
  await key(group, 'Tab');
  assert.equal(radio(el, 'one').getAttribute('aria-checked'), 'false');
  // ArrowDown from unselected selects the first choice and moves focus there.
  await key(group, 'ArrowDown');
  assert.equal(radio(el, 'one').getAttribute('aria-checked'), 'true');
  assert.equal(document.activeElement, radio(el, 'one'));
  // ArrowRight advances, ArrowLeft steps back, ArrowUp wraps to the last choice.
  await key(group, 'ArrowRight');
  assert.equal(radio(el, 'two').getAttribute('aria-checked'), 'true');
  await key(group, 'ArrowLeft');
  assert.equal(radio(el, 'one').getAttribute('aria-checked'), 'true');
  await key(group, 'ArrowUp');
  assert.equal(radio(el, 'three').getAttribute('aria-checked'), 'true');

  // ArrowUp from unselected selects the last choice.
  const unselected = await render(question({ flag: { type: 'boolean' } }, ['flag']));
  await key(unselected.el.querySelector('[role=radiogroup]')!, 'ArrowUp');
  assert.equal(radio(unselected.el, 'No').getAttribute('aria-checked'), 'true');

  // Focus, not the current selection, decides where a step starts: with "two" selected
  // but "three" focused, ArrowDown wraps to "one" instead of re-selecting "two".
  const strayed = await render(question({ pick: { type: 'string', enum: ['one', 'two', 'three'] } }, ['pick']));
  await pickRadio(strayed.el, 'two');
  radio(strayed.el, 'three').focus();
  await key(strayed.el.querySelector('[role=radiogroup]')!, 'ArrowDown');
  assert.equal(radio(strayed.el, 'one').getAttribute('aria-checked'), 'true');
  assert.equal(radio(strayed.el, 'two').getAttribute('aria-checked'), 'false');
  assert.equal(document.activeElement, radio(strayed.el, 'one'));

  // Read-only (disabled) radio groups ignore arrow keys.
  const locked = await render(question({ flag: { type: 'boolean' } }, ['flag']), true);
  await key(locked.el.querySelector('[role=radiogroup]')!, 'ArrowDown');
  assert.equal(radio(locked.el, 'Yes').getAttribute('aria-checked'), 'false');

  // A visible field instruction is the group's description, not part of its name.
  const helped = await render(question({ pick: { type: 'string', title: 'Pick', description: 'Choose one', enum: ['a', 'b'] } }, ['pick']));
  assert.equal(
    helped.el.querySelector('[role=radiogroup]')?.getAttribute('aria-describedby'),
    helped.el.querySelector('.acp-field-desc')?.id,
  );
});

test('long choice lists stay compact in a styled select and show the selected option description', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({
    const: `opt-${i}`,
    title: `Option ${i}`,
    description: i === 2 ? 'Detailed explanation for two' : undefined,
  }));
  const q = question({ pick: { type: 'string', description: 'Pick one', oneOf: many } }, [], { message: 'Pick one' });
  const { el } = await render(q);
  const select = el.querySelector<HTMLSelectElement>('select.text-input.acp-form-select')!;
  assert.ok(select);
  assert.equal(select.getAttribute('aria-label'), null);
  assert.equal(select.getAttribute('aria-labelledby'), el.querySelector('.approval-message')?.id, 'the heading names the select');
  assert.equal(select.getAttribute('aria-describedby'), null);
  assert.equal(select.closest('label'), null, 'the changing description stays out of the accessible name');
  await input(select, 'v:opt-2');
  assert.match(el.textContent!, /Detailed explanation for two/);
  const descId = select.getAttribute('aria-describedby');
  assert.ok(descId);
  assert.equal(el.querySelector(`[id="${descId}"]`)?.textContent, 'Detailed explanation for two');
  await input(select, '');
  assert.doesNotMatch(el.textContent!, /Detailed explanation for two/);
  assert.equal(select.getAttribute('aria-describedby'), null);
  await input(select, 'v:opt-4');
  await click(el, 'Submit');
  assert.equal(sent.at(-1)[2].content.pick, 'opt-4');

  // A titled field keeps its visible instruction, and the select describes itself with it plus any option note.
  const helped = await render(
    question({ pick: { type: 'string', title: 'Pick', description: 'Pick one', oneOf: many } }, [], { message: 'Choose a resource' }),
  );
  const helpedSelect = helped.el.querySelector<HTMLSelectElement>('select.acp-form-select')!;
  const helpId = helped.el.querySelector('.acp-field-desc')?.id;
  assert.ok(helpId);
  assert.equal(helpedSelect.getAttribute('aria-describedby'), helpId);
  await input(helpedSelect, 'v:opt-2');
  assert.equal(helpedSelect.getAttribute('aria-describedby'), `${helpId} ${helpId.replace(/-help$/, '-desc')}`);
  // An array's instruction likewise describes its group.
  const multi = await render(
    question({ text: { type: 'string' }, scopes: { type: 'array', description: 'Choose scopes', items: { enum: ['a'] } } }, ['text']),
  );
  assert.equal(multi.el.querySelector('fieldset')?.getAttribute('aria-describedby'), multi.el.querySelector('.acp-field-desc')?.id);
});
