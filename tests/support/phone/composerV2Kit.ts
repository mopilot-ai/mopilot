// Shared helpers for the rebuilt composer's attachment, voice and add-menu tests (plan R6): mount one view at a time, find a labelled button, tap, and build an upload item.
import assert from 'node:assert/strict';
import { act, createRoot, flush } from './component-kit';

const mounted: any[] = [];
export async function mount(node: any) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
  };
}
export const named = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
export const tap = async (el: Element | null) => {
  assert.ok(el, 'a control to tap');
  await act(async () => (el as HTMLElement).click());
  await flush();
};

export const item = (over: Record<string, unknown> = {}, file: Record<string, unknown> = {}) => ({
  key: 1,
  file: { name: 'photo.jpg', mime: 'image/jpeg', base64: 'QUJD', ...file },
  state: 'done',
  sent: 1,
  total: 1,
  id: 'f1',
  error: null,
  ...over,
});
