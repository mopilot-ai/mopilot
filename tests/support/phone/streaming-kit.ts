// Shared rig of the streaming-renderer component tests: a clock and animation frames the test drives, a themed reply that mounts and grows, and readers of the alpha each word drew with.
import { beforeEach, afterEach } from 'node:test';
import { act, createElement, createRoot, flush } from './component-kit';
import { animationFrames } from '../animationFrames.ts';

const base = '../../../mobile/src/ui/render/';
export const { Markdown } = await import(`${base}Markdown`);
export const { StreamingMarkdown } = await import(`${base}StreamingMarkdown`);
export const { RENDER_STRINGS } = await import(`${base}contract`);

/** Hex colours of six digits: only those can be faded. */
export const theme = {
  ink: '#111111',
  inkMuted: '#555555',
  inkFaint: '#888888',
  link: '#0066cc',
  line: '#dddddd',
  surface: '#ffffff',
  sunken: '#eeeeee',
  codeInk: '#222222',
  codeBg: '#f8f8f8',
  quoteBar: '#cccccc',
  addBg: '#ddffdd',
  delBg: '#ffdddd',
  syntax: { keyword: '#aa0000' },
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
export const actions = { openLink: () => undefined };

/** The rig of one test file: call once at the top; it resets the clock and the frames around every test. */
export function streamingRig() {
  const rig = {
    now: 1000,
    clock: () => rig.now,
    raf: undefined as unknown as ReturnType<typeof animationFrames>,
    mounted: [] as Array<{ root: any; host: HTMLElement }>,
    /** Mounts `Component` (Markdown by default) on `source`; `set` shows the next text with the same props. */
    async mount(source: string, props: Record<string, unknown> = {}, themed: any = theme, Component: any = Markdown) {
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      rig.mounted.push({ root, host });
      const element = (text: string, more: Record<string, unknown> = {}) =>
        createElement(Component, {
          ...(Component === Markdown ? { source: text } : { text }),
          theme: themed,
          strings: RENDER_STRINGS,
          actions,
          ...(Component === Markdown ? { fade: true, clock: rig.clock } : { id: 'reply', streaming: true }),
          ...props,
          ...more,
        });
      await act(async () => root.render(element(source)));
      await flush();
      return {
        host,
        root,
        set: async (text: string, more: Record<string, unknown> = {}) => {
          await act(async () => root.render(element(text, more)));
        },
      };
    },
    /** Runs frames of 16 ms for about `ms`. */
    async advance(ms: number) {
      for (let t = 0; t < ms; t += 16) {
        rig.now += 16;
        await act(async () => rig.raf.frame(rig.now));
      }
    },
  };
  beforeEach(() => {
    rig.now = 1000;
    rig.raf = animationFrames();
  });
  afterEach(async () => {
    for (const m of rig.mounted.splice(0)) {
      await act(async () => m.root.unmount());
      m.host.remove();
    }
    rig.raf.restore();
  });
  return rig;
}

export const alphaOf = (el: Element) =>
  Number(/rgba\(\d+,\d+,\d+,([\d.]+)\)/.exec(JSON.parse(el.getAttribute('data-style') ?? '{}').color ?? '')?.[1] ?? 1);

/** The alpha of each character of the selectable text at `index`, from the nested Text that colours it. */
export function charAlphas(host: HTMLElement, index = 0) {
  const paragraph = [...host.querySelectorAll('[data-selectable="true"]')][index]!;
  const out: number[] = [];
  const walk = (node: Node, alpha: number) => {
    if (node.nodeType === 3) for (const _ of node.textContent!) out.push(alpha);
    else
      for (const child of node.childNodes)
        walk(child, (child as Element).getAttribute?.('data-style') ? Math.min(alpha, alphaOf(child as Element)) : alpha);
  };
  walk(paragraph, 1);
  return { text: paragraph.textContent!, alphas: out };
}
/** The alpha of each word (its first character's) of a paragraph. */
export function wordAlphas(host: HTMLElement, index = 0) {
  const { text, alphas } = charAlphas(host, index);
  return [...text.matchAll(/\S+/g)].map((m) => ({ word: m[0], alpha: alphas[m.index!]! }));
}
/** The nested Texts (faded pieces) inside paragraphs. */
export const nested = (host: HTMLElement) => [...host.querySelectorAll('[data-selectable="true"] span')];
