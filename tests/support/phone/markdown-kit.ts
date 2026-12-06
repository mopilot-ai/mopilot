// Shared setup of the phone Markdown renderer tests: the theme, a mounted reply and the small readers of what it drew.
import { afterEach } from 'node:test';
import { act, createElement, createRoot, flush } from './component-kit';

export const markdownPath = '../../../mobile/src/ui/render/Markdown';
const contractPath = '../../../mobile/src/ui/render/contract';
const { Markdown } = await import(markdownPath);
export const { RENDER_STRINGS } = await import(contractPath);

export const theme = {
  ink: '#111',
  inkMuted: '#555',
  inkFaint: '#888',
  link: '#06c',
  line: '#ddd',
  surface: '#fff',
  sunken: '#eee',
  codeInk: '#222',
  codeBg: '#f8f8f8',
  quoteBar: '#ccc',
  addBg: '#dfd',
  delBg: '#fdd',
  syntax: { keyword: '#a00' },
  fonts: { sans: 'S', serif: 'Ser', mono: 'Mono' },
  sizes: { body: 16, small: 13, code: 12 },
  weights: { regular: '400', semibold: '600' },
  headings: {
    1: { fontSize: 24, lineHeight: 30, fontWeight: '600' },
    2: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
    3: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
    4: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
    5: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
    6: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  },
  dark: false,
};

const mounted: Array<{ root: any; host: HTMLElement }> = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

export type Calls = { links: string[]; images: Array<[string, string]>; copies: string[] };
/** Mounts a reply; returns its host, what the screen was asked to do, and a way to render again with other props. */
export async function draw(source: string, props: Record<string, unknown> = {}) {
  const calls: Calls = { links: [], images: [], copies: [] };
  const actions = {
    openLink: (url: string) => calls.links.push(url),
    openImage: (uri: string, alt: string) => calls.images.push([uri, alt]),
    copy: (text: string) => calls.copies.push(text),
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const element = (next: string, more: Record<string, unknown> = {}) =>
    createElement(Markdown, { source: next, theme, strings: RENDER_STRINGS, actions, ...props, ...more });
  await act(async () => root.render(element(source)));
  await flush();
  return {
    host,
    calls,
    again: async (next: string, more: Record<string, unknown> = {}) => {
      await act(async () => root.render(element(next, more)));
      await flush();
    },
  };
}
export const style = (el: Element | null | undefined) => JSON.parse(el?.getAttribute('data-style') ?? '{}');
export const byText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('span')].filter((el) => el.textContent === text).at(-1);
export const links = (host: HTMLElement) => [...host.querySelectorAll('[role="link"]')];
export const labels = (host: HTMLElement) => [...host.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')!);
