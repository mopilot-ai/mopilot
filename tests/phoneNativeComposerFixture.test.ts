// Native acceptance boundaries satisfy production client parsers before an isolated Xcode build is dispatched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { runtime, media } from './e2e/fixtures/phone-composer-native-fixture';
const clientPath = '../mobile/src/remote/client';
const menuPath = '../mobile/src/remote/composerMenu';
const { loadStart, loadOptions, startChat, ownedRequest } = await import(clientPath);
const { loadCommands, loadMentions, menusOffered } = await import(menuPath);

test('native fixture exposes valid pre-chat scopes, scrollable menus and a skill accepted through chat.start', async () => {
  const request = ownedRequest(runtime);
  const start = await loadStart(request);
  assert.deepEqual(
    start.harnesses.map((h: any) => h.id),
    ['claude', 'codex'],
  );
  const options = await loadOptions(request, 'codex', start.caps.ceiling);
  assert.equal(options.models[0].id, 'native-model');
  const scope = { harness: 'claude', projectId: 'native' };
  assert.deepEqual(await menusOffered(request, scope), { commands: true, mentions: true });
  assert.equal((await loadCommands(request, scope)).length, 8);
  const files = (await loadMentions(request, scope, '')).filter((r: any) => r.kind === 'file');
  assert.equal(files.length, 12);
  assert.equal(files.at(-1).path, 'src/file11.ts');
  assert.deepEqual(await loadMentions(request, { ...scope, projectId: null }, ''), []);
  await assert.rejects(loadMentions(request, 'not-a-chat', ''), /Follow an existing chat/);
  const skills = await loadCommands(request, { harness: 'codex', projectId: 'native' });
  assert.deepEqual(
    skills.map((r: any) => [r.name, r.as, r.skill]),
    [['native-skill', 'skill', true]],
  );
  const { chatId } = await startChat(request, {
    harness: 'codex',
    projectId: 'native',
    text: 'native prompt',
    model: 'native-model',
    effort: null,
    permission: 'default',
    account: null,
    worktree: false,
    startId: 'native-check',
    attachments: [],
    skills: ['native-skill'],
  });
  const followed = await request('chat.follow', { chatId });
  assert.equal(followed.items[0].text, 'Native start accepted: native-skill; native prompt');
});

test('native fixture supplies a decodable picture and ordered upload acknowledgments', async () => {
  const [file] = (await media.library(10)).picked;
  const png = Buffer.from(file.base64, 'base64');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [128, 64]);
  const part = await runtime.request('chat.attach', { stream: 's', index: 0, total: 2, name: file.name });
  assert.deepEqual(part, { stream: 's', received: 1, done: false });
  const done = await runtime.request('chat.attach', { stream: 's', index: 1, total: 2, name: file.name });
  assert.equal(done.done, true);
  assert.equal(done.id, '0123456789abcdef');
});

// the entry is written for the scratch project, where it sits beside `src`
const app = new URL('../mobile/src/MobileApp.tsx', import.meta.url).href;
const expo = new URL('./support/phone/entry-expo.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/phone-composer-native-entry.tsx')) {
      if (specifier === './src/MobileApp') return { url: app, shortCircuit: true };
      if (specifier === 'expo') return { url: expo, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const field = () => document.querySelector('input:not([placeholder="Search chats"])') as HTMLInputElement;
/** Every accessible name, picture name and line of text the walk has had on screen. */
const seen = new Set<string>();
function look() {
  for (const el of document.querySelectorAll('[aria-label], [alt]'))
    seen.add(el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? '');
  for (const el of document.querySelectorAll('*')) if (!el.children.length && el.textContent) seen.add(el.textContent);
}
const named = (label: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label);
async function settle(ms = 0) {
  if (ms) await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  await flush();
  look();
}
async function tap(label: string) {
  const el = named(label) ?? [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith(`${label},`));
  assert.ok(el, `button ${label}`);
  await act(async () => el.click());
  await settle();
}
/** Sets the field's whole text, as typing at its end does; an @ list waits for the fingers to pause. */
async function type(text: string) {
  const el = field();
  assert.ok(el, 'composer field');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(text.startsWith('@') ? 200 : 0);
}

async function menusAndPreview() {
  await type('/');
  await tap('Command /native07, Native menu row 7');
  assert.match(field().value, /\/native07/);
  await type('@');
  assert.ok(named('Chat Native companion'));
  await tap('File src/file11.ts');
  assert.match(field().value, /@src\/file11\.ts/);
  await tap('Add to session');
  await tap('Photos');
  await tap('View native-pattern.png');
  await tap('Close image');
  assert.equal(named('Close image'), undefined);
  await tap('Remove native-pattern.png');
  assert.equal(named('View native-pattern.png'), undefined);
  await type('');
}

async function mountEntry() {
  const entryPath = './e2e/fixtures/phone-composer-native-entry';
  await import(entryPath);
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement((globalThis as any).__phoneRegistered)));
  await settle();
  return async () => {
    await act(async () => root.unmount());
    host.remove();
  };
}

// the journey runs only before a release: it is walked through the production app on every change (#6079)
test('the native composer journey walks the production screens and finds every word it taps or waits for', async () => {
  let close = await mountEntry();
  await tap('Start a new chat');
  await tap('New chat');
  await tap('Project');
  await tap('Native project');
  await menusAndPreview();
  await tap('New chat');
  await tap('Agent');
  await tap('Codex');
  await type('/native-skill');
  await tap('Skill /native-skill, Native selected skill');
  assert.ok(named('Remove skill native-skill'));
  await type('native prompt');
  await tap('Start chat');
  assert.match(document.body.textContent!, /Native start accepted: native-skill; native prompt/);
  await close();

  close = await mountEntry();
  await tap('Open chat Composer native chat');
  await menusAndPreview();
  assert.match(document.body.textContent!, /Native transcript line 19/);
  await close();

  const journey = readFileSync('tests/e2e/fixtures/PhoneComposerUITests.swift', 'utf8');
  const waited = [...journey.matchAll(/\b(element|containing|tap|pickInSheet|menuScroll|scrollPick|chip)\("([^"\\]+)"/g)];
  assert.ok(waited.length >= 20);
  for (const [, how, label] of waited)
    assert.ok(
      [...seen].some((line) =>
        how === 'containing' ? line.includes(label!) : how === 'chip' ? line.startsWith(`${label},`) : line === label,
      ),
      `the app never shows ${how} "${label}"`,
    );
});
