// The screen, canvas, pictures and video players the picture-notes tests share.
import { window } from './dom.ts';
import type { NativeApi } from '../../src/lib/native';

export { window };

export const { createElement, act } = await import('react');
export const { createRoot } = await import('react-dom/client');
export const { ZoomableImage } = await import('../../src/components/ui/ImageLightbox.tsx');
export const { AgentChatContext } = await import('../../src/components/agents/AgentChatContext.ts');
export const { NotesChat } = await import('../../src/components/ui/notes/notesTarget.ts');
export const { addNotes, videoFrame } = await import('../../src/components/ui/notes/addNotes.ts');
export const { FileMediaPreview } = await import('../../src/components/panels/FileMediaPreview.tsx');
export const { SketchPad } = await import('../../src/components/composer/SketchPad.tsx');
export const { composerOpened } = await import('../../src/lib/composerPresence.ts');
export const { installNative } = await import('../../src/lib/native.ts');
export const { get, set } = await import('../../src/store/core.ts');

// happy-dom has no canvas and decodes no pictures
export const drawn: string[] = [];
const proto = (window as any).HTMLCanvasElement.prototype;
proto.getContext = () =>
  new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          void drawn.push(`${k} ${a.length}`),
      set: () => true,
    },
  );
export const pixels = { url: 'data:image/png;base64,AA', readable: true };
proto.toDataURL = () => pixels.url;
export const loaded: string[] = [];
(globalThis as any).Image = class {
  naturalWidth = 40;
  naturalHeight = 30;
  crossOrigin = '';
  src = '';
  async decode() {
    loaded.push(this.src);
    if (!pixels.readable) throw new Error('no');
  }
};
let saved = 0;
export const disk: { save: () => Promise<string | null> } = { save: async () => `/tmp/paste-${++saved}.png` };
installNative({
  fs: { saveTempImage: () => disk.save(), pixelsToken: async () => 'T' },
  speech: { composerActive: async () => {}, textDraft: async () => {} },
} as unknown as NativeApi);

export const received: { threadId: string | null; text: string; attachments: { name: string }[] }[] = [];
export const screen = { composer: true };
window.addEventListener('composer-insert', (e: any) => {
  if (!screen.composer) return;
  e.detail.handled = true;
  received.push(e.detail);
});

export async function mount(t: any, node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
  });
  await act(() => root.render(node as any));
  return { host, root };
}

export const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T;
export const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name) as HTMLButtonElement;
export const press = (name: string) => act(async () => button(name).click());
export const key = (k: string, more: object = {}, on: any = document.activeElement) =>
  act(() => void on.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more })));
export const pointer = (type: string, on: Element, x: number, y: number, button = 0) =>
  act(
    () =>
      void on.dispatchEvent(
        new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, pointerId: 1 }) as any,
      ),
  );
export const marks = () => [...document.querySelectorAll('.picture-note-mark')].map((m) => m.getAttribute('aria-label'));
export const place = (i = 0) => {
  const el = document.querySelectorAll<HTMLElement>('.picture-note')[i];
  return [el.style.left, el.style.top, el.style.width];
};
export const sized = () => {
  $('.picture-notes-surface').getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
};
export const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
  });

export const picture = (chat: string, props: object) =>
  createElement(AgentChatContext.Provider, { value: chat }, createElement(ZoomableImage, { src: 'data:image/png;base64,BB', ...props }));

/** The hidden player a frame is read through: it loads and seeks when told to. */
export function players(fail: boolean) {
  const real = document.createElement.bind(document);
  const made: any[] = [];
  document.createElement = ((tag: string) => {
    if (tag !== 'video') return real(tag);
    const video: any = {
      videoWidth: 64,
      videoHeight: 36,
      removeAttribute() {},
      load() {},
      set currentTime(at: number) {
        video.at = at;
        queueMicrotask(() => video.onseeked());
      },
      set src(url: string) {
        video.url = url;
        queueMicrotask(() => (fail ? video.onerror() : video.onloadeddata()));
      },
    };
    made.push(video);
    return video;
  }) as typeof document.createElement;
  return { made, restore: () => void (document.createElement = real) };
}
