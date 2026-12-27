// Notes on a picture: the pins and boxes, the list that goes with them, and the marked copy at the picture's own size.
import { exportPng, type Point } from './canvasDrawing';
import { NOTE_MARK } from './brandColors';

/** Places are fractions of the picture. A pin has no size. */
export interface Note {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  text: string;
}

/** The largest side a model takes, and the largest picture the app attaches (app/chromePanelFiles.cjs MAX_BYTES). */
export const MAX_SIDE = 8000;
export const MAX_BYTES = 20 * 1024 * 1024;

const within = (v: number, max: number) => Math.min(max, Math.max(0, v));

export const placeNote = (note: Note, x: number, y: number): Note => ({
  ...note,
  x: within(x, 1 - (note.w ?? 0)),
  y: within(y, 1 - (note.h ?? 0)),
});

export const sizeNote = (note: Note & { w: number; h: number }, w: number, h: number): Note => ({
  ...note,
  w: Math.max(0.01, within(w, 1 - note.x)),
  h: Math.max(0.01, within(h, 1 - note.y)),
});

/** Nothing to undo between the two: a move against an edge leaves a note where it was. */
export const sameNote = (a: Note, b: Note) =>
  a.text === b.text && (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 1e-9 || a[k] === b[k]);

/** A press and release: a pin where they are together, a box between them once dragged. */
export function drawnNote(from: Point, to: Point, dragged: boolean, id: string): Note {
  const a = { x: within(from.x, 1), y: within(from.y, 1) };
  if (!dragged) return { id, ...a, text: '' };
  const b = { x: within(to.x, 1), y: within(to.y, 1) };
  return { id, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y), text: '' };
}

export function clock(seconds: number) {
  const s = Math.floor(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export function noteList(name: string, notes: Note[], at?: number) {
  const where = at === undefined ? name : `${name} at ${clock(at)}`;
  const lines = notes.map((n, i) => {
    const kind = n.w === undefined ? 'Pin' : 'Box';
    const text = n.text.trim();
    return `${i + 1}. ${kind}${text ? `: ${text}` : ''}`;
  });
  return [`Notes on ${where}:`, ...lines].join('\n');
}

export function drawNotes(ctx: CanvasRenderingContext2D, width: number, height: number, notes: Note[]) {
  const radius = Math.max(11, Math.round(Math.max(width, height) / 90));
  const line = Math.max(2, Math.round(radius / 4));
  notes.forEach((note, i) => {
    let x = note.x * width;
    let y = note.y * height;
    if (note.w !== undefined) {
      for (const [color, wide] of [
        [NOTE_MARK.shade, line * 3],
        [NOTE_MARK.edge, line * 2],
        [NOTE_MARK.fill, line],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = wide;
        ctx.strokeRect(x, y, note.w * width, note.h! * height);
      }
    }
    // the number stays whole on a picture's edge
    x = Math.min(width - radius - line, Math.max(radius + line, x));
    y = Math.min(height - radius - line, Math.max(radius + line, y));
    for (const [color, r] of [
      [NOTE_MARK.shade, radius + line],
      [NOTE_MARK.edge, radius + line / 2],
      [NOTE_MARK.fill, radius - line / 2],
    ] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = NOTE_MARK.edge;
    ctx.font = `bold ${radius}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), x, y);
  });
}

type Source = CanvasImageSource & { naturalWidth: number; naturalHeight: number };

/** The picture with its notes drawn on a new canvas, made smaller until it fits what can be attached. */
export function markedPicture(image: Source, notes: Note[], canvas = () => document.createElement('canvas')) {
  // a picture without a size of its own (some SVGs) is drawn at a common one
  const width = image.naturalWidth || 1024;
  const height = image.naturalHeight || 1024;
  let scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  for (;;) {
    const c = canvas();
    c.width = Math.max(1, Math.round(width * scale));
    c.height = Math.max(1, Math.round(height * scale));
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0, c.width, c.height);
    drawNotes(ctx, c.width, c.height, notes);
    const url = exportPng(c);
    // base64 carries three bytes in four characters
    if (url.length * 0.75 <= MAX_BYTES || Math.max(c.width, c.height) <= 1000) return url;
    scale *= 0.75;
  }
}
