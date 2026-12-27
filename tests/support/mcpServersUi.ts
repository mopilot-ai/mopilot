// The kit for the MCP servers settings tests (pages/settings/McpServers.tsx and its parts): a fake gateway bridge, the page rendered into a container, and the helpers the tests click and type with.
import { afterEach } from 'node:test';
import { window } from './dom.ts';
import * as React from 'react';
import { stubStore } from './stubs.ts';
import { installNativeStub } from './ports/native.ts';

export const { act, createElement } = React;
export const f: any = {
  calls: [] as any[][],
  view: null as any,
  error: null as any,
  fail: null as string | null,
  found: [] as any[],
  importAnswer: null as any,
  changed: null as null | (() => void),
};
const answer = (name: string, ...args: any[]) => {
  f.calls.push([name, ...args]);
  if (f.throws) throw new Error(f.throws);
  if (f.throwsRaw) throw f.throwsRaw;
  return f.fail ? { ok: false, error: f.fail } : { ok: true };
};
installNativeStub({
  gateway: {
    list: async () => {
      f.calls.push(['list']);
      await f.gate;
      if (f.listThrows) throw f.listThrows;
      return f.error ? { ok: false, error: f.error } : { ok: true, ...f.view };
    },
    add: async (spec: any, shown: any) => {
      f.calls.push(['add', spec, shown]);
      if (f.throws) throw new Error(f.throws);
      if (f.throwsRaw) throw f.throwsRaw;
      const failOne = f.failNames?.[spec.name];
      if (failOne) return { ok: false, error: failOne };
      if (f.fail) return { ok: false, error: f.fail };
      return { ok: true, key: `k-${spec.name}` };
    },
    connect: async (key: string, c: any) => {
      f.calls.push(['connect', key, c]);
      if (f.throws) throw new Error(f.throws);
      if (f.throwsRaw) throw f.throwsRaw;
      return f.connectFail ? { ok: false, error: f.connectFail } : { ok: true };
    },
    disconnect: async (key: string) => answer('disconnect', key),
    restart: async (key: string) => answer('restart', key),
    signIn: async (key: string) => answer('signIn', key),
    cancelSignIn: async (key: string) => answer('cancelSignIn', key),
    remove: async (key: string) => answer('remove', key),
    setEnabled: async (key: string, on: boolean) => answer('setEnabled', key, on),
    setAgent: async (key: string, agent: string, offered: boolean) => answer('setAgent', key, agent, offered),
    importList: async () => {
      f.calls.push(['importList']);
      if (f.importThrowsRaw) throw f.importThrowsRaw;
      if (f.importThrows) throw new Error(f.importThrows);
      return f.fail ? { ok: false, error: f.fail } : { ok: true, found: f.found };
    },
    import: async (picks: any) => {
      f.calls.push(['import', picks]);
      if (f.importThrowsRaw2) throw f.importThrowsRaw2;
      if (f.importThrows2) throw new Error(f.importThrows2);
      return f.importAnswer ?? { ok: true, added: picks.length, failed: [] };
    },
    onChanged: (cb: () => void) => ((f.changed = cb), () => (f.changed = null)),
  },
});
stubStore({ toast: (...a: unknown[]) => f.calls.push(['toast', ...a]) });
const { createRoot } = await import('react-dom/client');
const { McpServers } = await import('../../src/components/pages/settings/McpServers.tsx');

export let root: ReturnType<typeof createRoot> | null = null;
export let container: HTMLElement;
export const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
export async function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(McpServers)));
  await settle();
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  container?.remove();
  Object.assign(f, {
    calls: [],
    view: null,
    error: null,
    fail: null,
    found: [],
    importAnswer: null,
    throws: null,
    throwsRaw: null,
    connectFail: null,
    gate: null,
    listThrows: null,
    importThrows: null,
    importThrowsRaw: null,
    importThrowsRaw2: null,
    importThrows2: null,
    failNames: null,
  });
});
export const click = (el: Element) => act(async () => void el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as any));
export const byText = (label: string, scope: ParentNode = container) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent!.trim() === label) as HTMLButtonElement;
export const byLabel = (label: string) => container.querySelector(`[aria-label="${label}"]`) as HTMLElement;
export async function type(el: Element, value: string) {
  const proto = el instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
  });
}
export const server = (o: any = {}) => ({
  key: 'k1',
  name: 'Team',
  transport: 'http',
  target: 'https://team.example/mcp',
  auth: 'none',
  enabled: true,
  off: [],
  credential: 'none',
  signingIn: false,
  status: 'ready',
  error: null,
  tools: [{ name: 'a' }, { name: 'b' }],
  ...o,
});
export const ok = (servers: any[]) => (f.view = { state: 'ok', servers });
export const rowText = () => [...container.querySelectorAll('.settings-row')].map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
export const sent = (name: string) => f.calls.filter((c: any[]) => c[0] === name);

/** The `.mcp-server` block for a server, found by its key. */
export const serverBlock = (key: string) => container.querySelector(`.mcp-server[data-key="${key}"]`) as HTMLElement;
/** Opens a server's row (its own, not its toggle) to show its detail; closes it again on a second call. */
export const openServer = (key: string) => click(serverBlock(key).querySelector('.settings-row')!);
/** The opened detail of a server, or null before it is opened. */
export const detailOf = (key: string) => serverBlock(key).querySelector('.mcp-detail') as HTMLElement | null;

/** Unmounts the page now (a test that renders again, or checks what a late answer does after it is gone). */
export async function unmount() {
  if (root) await act(async () => root!.unmount());
  root = null;
}
