// The composer's local drawing canvas produces a PNG and keeps its drawing when attachment admission refuses.
import { useEffect, useRef, useState } from 'react';
import { SKETCH } from '../../lib/brandColors';
import { Eraser } from '../ui/icons';
import { exportPng, fillCanvas, pointOn, strokeSegment, type Point } from '../../lib/canvasDrawing';
import { cancelOnEscape } from '../../lib/focus';
import { useFocusWhileOpen } from '../ui/MenuList';

/** "Sketch": a small drawing pad; the drawing is attached to the message as a PNG. */
export function SketchPad({ onClose, onInsert }: { onClose: () => void; onInsert: (dataUrl: string) => Promise<boolean> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState<string>(SKETCH.ink);
  const [width, setWidth] = useState(3);
  const drawing = useRef<Point | null>(null);
  // it takes the keyboard from the box, which would otherwise send or stop the turn from behind the pad
  const pad = useRef<HTMLDivElement>(null);
  useFocusWhileOpen(pad);
  useEffect(() => {
    fillCanvas(ref.current!, SKETCH.paper);
  }, []);
  const pos = (e: React.PointerEvent) => {
    const at = pointOn(e, ref.current!);
    return { x: at.x * ref.current!.width, y: at.y * ref.current!.height };
  };
  const line = (a: Point, b: Point) => strokeSegment(ref.current!, a, b, color, color === SKETCH.paper ? width * 6 : width);
  return (
    <div
      className="sketch-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => void cancelOnEscape(e, onClose)}
    >
      <div ref={pad} className="sketch" role="dialog" aria-modal="true" aria-label="Sketch" tabIndex={-1}>
        <div className="sketch-head">
          <span>Sketch</span>
          <div className="sketch-tools">
            {SKETCH.pens.map((c) => (
              <button
                key={c}
                className={`sketch-color ${color === c ? 'on' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={`Color ${c}`}
              />
            ))}
            <button
              className={`sketch-tool ${color === SKETCH.paper ? 'on' : ''}`}
              onClick={() => setColor(SKETCH.paper)}
              aria-label="Eraser"
            >
              <Eraser size={15} />
            </button>
            <input
              type="range"
              min={1}
              max={12}
              value={width}
              onChange={(e) => setWidth(Number(e.target.value))}
              aria-label="Stroke width"
            />
            <button className="sketch-tool" onClick={() => fillCanvas(ref.current!, SKETCH.paper)}>
              Clear
            </button>
          </div>
        </div>
        <canvas
          ref={ref}
          width={1200}
          height={760}
          className="sketch-canvas"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture(e.pointerId);
            drawing.current = pos(e);
            line(drawing.current, drawing.current);
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const p = pos(e);
            line(drawing.current, p);
            drawing.current = p;
          }}
          onPointerUp={() => (drawing.current = null)}
        />
        <div className="sketch-foot">
          <button className="btn-pill" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn-white"
            onClick={async () => {
              if (await onInsert(exportPng(ref.current!))) onClose();
            }}
          >
            Insert
          </button>
        </div>
      </div>
    </div>
  );
}
