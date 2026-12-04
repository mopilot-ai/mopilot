// The native links journey's fake computer and the words it taps and waits for are held to the production screens before a Xcode build is dispatched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

// the entry is written for the scratch project, where it sits beside `src`
const app = new URL('../mobile/src/MobileApp.tsx', import.meta.url).href;
const expo = new URL('./support/phone/entry-expo.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/phone-links-native-entry.tsx')) {
      if (specifier === './src/MobileApp') return { url: app, shortCircuit: true };
      if (specifier === 'expo') return { url: expo, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const entryPath = './e2e/fixtures/phone-links-native-entry';
await import(entryPath);
const Entry = (globalThis as any).__phoneRegistered;
const journey = readFileSync('tests/e2e/fixtures/PhoneLinksUITests.swift', 'utf8');

type Step = { how: 'tap' | 'tapLink' | 'element' | 'gone'; label: string };
/** The XCTest's own steps, in order, so a change to either side is walked here. */
function stepsOf(name: string): Step[] {
  const body = journey.split(`func ${name}()`)[1]!.split('\n  }\n')[0]!;
  const found = body.matchAll(/\b(tap|tapLink|element)\("([^"]+)"\)(\n\s+XCTAssertFalse)?/g);
  return [...found].map((m) => ({ how: m[3] ? 'gone' : (m[1] as Step['how']), label: m[2]! }));
}

const labelled = (label: string) => [...document.querySelectorAll('[aria-label]')].filter((el) => el.getAttribute('aria-label') === label);
const reads = (label: string) => labelled(label).length > 0 || [...document.querySelectorAll('*')].some((el) => el.textContent === label);

async function walk(name: string) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Entry)));
  await flush();
  const steps = stepsOf(name);
  for (const [at, { how, label }] of steps.entries()) {
    const where = `${name} step ${at + 1}: ${how} "${label}"`;
    if (how === 'element') assert.ok(reads(label), where);
    // the sheet that offered it went with the link, so nothing covers the target
    else if (how === 'gone') assert.ok(!reads(label), where);
    else {
      const el =
        how === 'tap'
          ? labelled(label).find((node) => node.tagName === 'BUTTON')
          : [...document.querySelectorAll('[role="link"]')].find((node) => node.textContent!.startsWith(label));
      assert.ok(el, where);
      await act(async () => (el as HTMLElement).click());
      await flush();
    }
  }
  const stack = host.querySelector('[data-stack]')!.getAttribute('data-stack');
  await act(async () => root.unmount());
  host.remove();
  return { steps, stack };
}

// the journey runs only before a release: it is walked against this fake computer on every change (#6079)
test('the reply-link journey walks the production screens and ends on the list', async () => {
  const { steps, stack } = await walk('testReplyLinksAndCyclicBackStack');
  assert.ok(steps.length >= 10);
  assert.equal(stack, 'home');
});

test('the Needs-input and plan-link journey walks the production screens and ends on the list', async () => {
  const { steps, stack } = await walk('testFamilyNeedsInputAndPlanLink');
  assert.ok(steps.length >= 9);
  assert.equal(stack, 'home');
});

test('a reply is read as its rendered blocks, so the journey waits for no speaker label or Markdown source', () => {
  assert.doesNotMatch(journey, /"MoPilot: |\]\(/);
});
