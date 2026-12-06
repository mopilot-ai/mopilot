// Shared setup for the mermaid and KaTeX renderer tests: a theme, a mount that cleans up after itself, a promise a test settles by hand, and a record of React's console errors.
import { afterEach } from 'node:test';
import { act, createElement, createRoot, flush } from './component-kit.ts';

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
  syntax: {},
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

const mounted: any[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

/** Mounts `node` in the page; returns its host, a way to render other props into it, and a way to unmount it. */
export async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = { root, host, gone: false };
  mounted.push(entry);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
    unmount: async () => {
      entry.gone = true;
      await act(async () => root.unmount());
    },
  };
}

/** A promise the test settles when it chooses. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** What React printed to console.error while `run` ran (a state update on an unmounted block shows up here). */
export async function consoleErrors(run: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void seen.push(args.map(String).join(' '));
  try {
    await run();
  } finally {
    console.error = original;
  }
  return seen;
}

export { act, createElement, flush };
