// Canvas drawing and PNG export that the sketch pad and picture notes share.
export interface Point {
  x: number;
  y: number;
}

/** Where a pointer is on an element, as fractions of its drawn size, so it holds at any window size or zoom. */
export function pointOn(e: { clientX: number; clientY: number }, element: Element): Point {
  const r = element.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}

export function fillCanvas(canvas: HTMLCanvasElement, color: string) {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

export function strokeSegment(canvas: HTMLCanvasElement, a: Point, b: Point, color: string, width: number) {
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

export const exportPng = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/png');
