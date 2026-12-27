// Pinching a picture or a PDF page: 100% to 400%, a way back to the fitted size, and a redraw once the pinch rests.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';

installNativeStub({});
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as any;
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 600, configurable: true });
// every picture and canvas is as wide as its style says
Object.defineProperty(window.Element.prototype, 'getBoundingClientRect', {
  configurable: true,
  value(this: HTMLElement) {
    const width = Number.parseFloat(this.style?.width ?? '') || 200;
    return { left: 10, top: 10, width, height: width, right: 10 + width, bottom: 10 + width, x: 10, y: 10 };
  },
});
const sizes: number[] = [];
let huge = 1;
const page = {
  getViewport: ({ scale }: { scale: number }) => ({
    width: 600 * scale * (scale === 1 ? 1 : huge),
    height: 800 * scale * (scale === 1 ? 1 : huge),
  }),
  render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
    sizes.push(canvas.width * canvas.height);
    return { promise: Promise.resolve(), cancel: () => {} };
  },
  getTextContent: async () => ({ items: [] }),
};
mock.module('../src/lib/previewPdf.ts', {
  namedExports: {
    openPreviewPdf: async () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => page }), destroy: async () => {} }),
  },
});
const { createElement: h, act } = await import('react');
const { pinched, PINCH_MAX } = await import('../src/lib/usePinchZoom.ts');
const { FileImagePreview } = await import('../src/components/panels/FileImagePreview.tsx');
const { FilePdfPreview } = await import('../src/components/panels/FilePdfPreview.tsx');
const { ImageLightbox } = await import('../src/components/ui/ImageLightbox.tsx');

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const wheel = async (target: Element, deltaY: number, ctrlKey = true) => {
  const event = new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY });
  Object.defineProperties(event, { ctrlKey: { value: ctrlKey }, clientX: { value: 110 }, clientY: { value: 60 } });
  await act(() => void target.dispatchEvent(event));
  return event.defaultPrevented;
};
const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === name);

test('a pinch stays between the fitted size and four times it', () => {
  assert.equal(pinched(1, 500), 1);
  assert.equal(pinched(1, -500), PINCH_MAX);
  assert.ok(pinched(2, -10) > 2 && pinched(2, 10) < 2);
});

test('a pinched picture grows around the pointer and Fit puts it back; a plain scroll is left alone', async () => {
  const shown = await render(h(FileImagePreview, { path: '/repo/a.png', onRetry: () => {}, onReady: () => {}, onFailure: () => {} }));
  const box = shown.host.querySelector('.file-image-preview') as HTMLElement;
  const img = box.querySelector('img')!;
  assert.equal(await wheel(box, -50, false), false);
  assert.equal(await wheel(box, 50), true);
  assert.equal(img.style.width, '');
  await wheel(box, -500);
  assert.equal(img.style.width, '800px');
  // the point half way across stays at x 110 once the picture is four times as wide
  assert.equal(box.scrollLeft, 300);
  assert.ok(box.classList.contains('zoomed'));
  await act(() => button(box, 'Fit')!.click());
  assert.equal(img.style.width, '');
  assert.equal(button(box, 'Fit'), undefined);
  await shown.unmount();
});

test('a pinch over a picture that did not load changes nothing', async () => {
  const shown = await render(h(FileImagePreview, { path: '/repo/bad.png', onRetry: () => {}, onReady: () => {}, onFailure: () => {} }));
  await act(() => void shown.host.querySelector('img')!.dispatchEvent(new window.Event('error')));
  const box = shown.host.querySelector('.file-image-preview')!;
  await wheel(box, -500);
  assert.equal(button(box, 'Fit'), undefined);
  await shown.unmount();
});

test('the lightbox pinches too, keeps Tab among its buttons, and a backdrop press still closes it', async () => {
  let closed = 0;
  const shown = await render(h(ImageLightbox, { src: 'data:image/png;base64,AA==', onClose: () => closed++ }));
  const dialog = document.querySelector('.lightbox') as HTMLElement;
  await wheel(dialog, -500);
  assert.ok(button(dialog, 'Fit'));
  const tab = () => act(() => void window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', cancelable: true })));
  await tab();
  assert.equal(document.activeElement!.textContent, 'Fit');
  await tab();
  assert.equal(document.activeElement!.getAttribute('aria-label'), 'Close');
  await act(() => button(dialog, 'Fit')!.click());
  assert.ok(!dialog.classList.contains('zoomed'));
  await act(() => void dialog.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, detail: 1 })));
  assert.equal(closed, 1);
  await shown.unmount();
});

test('a pinched page stretches at once, is drawn again when the pinch rests, and never past the pixel limit', async () => {
  sizes.length = 0;
  const shown = await render(h(FilePdfPreview, { data: new Uint8Array([1]), onRetry: () => {} }));
  await settle(20);
  const scroll = () => shown.host.querySelector('.pdf-page-scroll')!;
  const canvas = () => shown.host.querySelector('canvas')!;
  const first = canvas();
  assert.equal(first.style.width, '576px');
  await wheel(scroll(), -500);
  assert.equal(canvas(), first);
  assert.equal(first.style.width, '2304px');
  assert.equal(sizes.length, 1);
  const select = shown.host.querySelector('select')!;
  assert.equal(select.selectedOptions[0].textContent, '400%');
  await settle(260);
  assert.notEqual(canvas(), first);
  assert.equal(canvas().width, 2304);
  huge = 10;
  await act(() => {
    select.value = '2';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  await settle(20);
  assert.ok(sizes.at(-1)! <= 16_000_000);
  assert.equal(canvas().style.width, '11520px');
  await shown.unmount();
});
