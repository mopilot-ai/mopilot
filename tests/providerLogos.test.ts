// A provider's logo for the provider lists: the main process fetches models.dev's SVG once and checks it (electron/harness/opencode/logos.cjs,
// its IPC in electron/app/ipc/providers.cjs), and the window draws it at 20px or a monogram (src/components/harness/basic/ProviderLogo.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, until } from './support/pages-kit.ts';
import { useFakeNative } from './support/ports/native.ts';

const require = createRequire(import.meta.url);
await import('../src/lib/native/providers.ts');
const { providerLogos, LOGO_URL } = require('../electron/harness/opencode/logos.cjs');
const { register } = require('../electron/app/ipc/providers.cjs');
const { ProviderLogo, forgetLogos } = await import('../src/components/harness/basic/ProviderLogo.tsx');

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>';
const answer = (body: string | Blob, type = 'image/svg+xml', status = 200) =>
  new Response(body, { status, headers: { 'content-type': type } });

test('a small SVG becomes a data URL, kept for the run; one ask for a provider at a time', async () => {
  const urls: string[] = [];
  const logos = providerLogos({ fetch: async (u: string) => (urls.push(u), answer(SVG)) });
  const [a, b] = await Promise.all([logos.logo('anthropic'), logos.logo('anthropic')]);
  assert.equal(a, `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`);
  assert.equal(b, a);
  assert.equal(await logos.logo('anthropic'), a);
  assert.deepEqual(urls, [`${LOGO_URL}anthropic.svg`]);
});

test('anything but a small SVG is no logo, and a provider id that is not one is never asked for', async () => {
  const asked: string[] = [];
  const replies: Record<string, () => Response | Promise<Response>> = {
    html: () => answer('<svg/>', 'text/html'),
    missing: () => answer('nope', 'image/svg+xml', 404),
    empty: () => answer(''),
    big: () => answer(`<svg>${'x'.repeat(70_000)}</svg>`),
    untyped: () => new Response(new Blob([SVG])),
    notsvg: () => answer('<html>not a drawing</html>'),
    down: () => Promise.reject(new Error('offline')),
  };
  const logos = providerLogos({ fetch: async (u: string) => (asked.push(u), replies[/logos\/(\w+)\.svg/.exec(u)![1]]()) });
  for (const id of Object.keys(replies)) assert.equal(await logos.logo(id), null, id);
  for (const bad of [7, '', 'a/b', '../x', 'x'.repeat(101), null]) assert.equal(await logos.logo(bad), null);
  assert.equal(asked.length, Object.keys(replies).length);
});

test('a failed ask is not repeated for ten minutes, then made again', async () => {
  let clock = 0;
  let up = false;
  let asks = 0;
  const logos = providerLogos({
    now: () => clock,
    fetch: async () => (asks++, up ? answer(SVG) : Promise.reject(new Error('offline'))),
  });
  assert.equal(await logos.logo('groq'), null);
  clock = 9 * 60_000;
  assert.equal(await logos.logo('groq'), null);
  assert.equal(asks, 1);
  clock = 11 * 60_000;
  up = true;
  assert.match(await logos.logo('groq'), /^data:image\/svg\+xml;base64,/);
  assert.equal(asks, 2);
});

test('the IPC hands a window the logo with no harness or server involved', async () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  register(
    {},
    { handle: (c: string, f: any) => handlers.set(c, f), live: {}, shellEnv: { childEnv: () => ({}) } },
    { fetch: async () => answer(SVG) },
  );
  assert.match(await handlers.get('providers:logo')!('openai'), /^data:image\/svg\+xml/);
  assert.equal(await handlers.get('providers:logo')!(7), null);
  // without a test network the process's own fetch is used (never reached here: the id is refused first)
  const own = new Map<string, (...a: any[]) => any>();
  register({}, { handle: (c: string, f: any) => own.set(c, f), live: {}, shellEnv: { childEnv: () => ({}) } });
  assert.equal(await own.get('providers:logo')!('a/b'), null);
});

test('the window draws the logo at 20px, a monogram when there is none, and asks once per provider', async (t) => {
  const asked: string[] = [];
  let reply: () => Promise<string | null> = async () => 'data:image/svg+xml;base64,AAAA';
  useFakeNative(t, { providers: { logo: async (id: string) => (asked.push(id), reply()) } });
  forgetLogos();
  const v = await render(h('div', null, h(ProviderLogo, { id: 'a', name: 'Alpha' })));
  await until('the image', () => v.host.querySelector('img')?.getAttribute('src') === 'data:image/svg+xml;base64,AAAA');
  assert.equal(v.host.querySelector<HTMLElement>('img')!.style.height, '20px');
  await v.rerender(h('div', null, h(ProviderLogo, { id: 'a', name: 'Alpha', size: 28 })));
  assert.equal(v.host.querySelector<HTMLElement>('img')!.style.width, '28px');
  assert.deepEqual(asked, ['a'], 'a logo seen is not asked for again');
  // none, or an error: a monogram of the first letter
  reply = async () => null;
  await v.rerender(h('div', null, h(ProviderLogo, { id: 'b', name: ' beta' })));
  await until('settled', () => asked.includes('b'));
  assert.equal(v.host.querySelector('.provider-monogram')!.textContent, 'B');
  reply = () => Promise.reject(new Error('bridge down'));
  await v.rerender(h('div', null, h(ProviderLogo, { id: 'c', name: 'Cohere' })));
  await until('asked', () => asked.includes('c'));
  assert.equal(v.host.querySelector('.provider-monogram')!.textContent, 'C');
  // gone before it answered: nothing to update
  let release: (u: string | null) => void = () => {};
  reply = () => new Promise((r) => (release = r));
  await v.rerender(h('div', null, h(ProviderLogo, { id: 'd', name: 'Delta' })));
  await v.rerender(h('div'));
  release('data:image/svg+xml;base64,BBBB');
  await v.unmount();
});
