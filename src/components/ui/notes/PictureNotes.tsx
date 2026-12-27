// The full-window editor for pins and boxes on a picture, each with a short note, with undo and keyboard control.
import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { pointOn, type Point } from '../../../lib/canvasDrawing';
import { commit, redo, startHistory, undo } from '../../../lib/history';
import { drawnNote, placeNote, sameNote, sizeNote, type Note } from '../../../lib/pictureNotes';
import { imeComposing } from '../../../lib/focus';
import { NOTE_MARK } from '../../../lib/brandColors';
import { X } from '../icons';
import { addNotes } from './addNotes';
import { frameSlot, keptFrames, keptNotes } from './keptNotes';
import type { NotesTarget } from './notesTarget';

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const STEP = 0.01;
const percent = (v: number) => `${v * 100}%`;

type Drag = { from: Point; client: Point; dragged: boolean } & ({ id?: undefined } | { id: string; grab: Point; tag: string });

export function PictureNotes({
  target,
  src,
  name,
  at,
  video,
  onClose,
  onAdded,
}: {
  target: NotesTarget;
  src: string;
  name: string;
  at?: number;
  /** the path of the video `src` is a frame of */
  video?: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const key = `${target.chatId}\n${video ?? name}\n${at}\n${src}`;
  const slot = video === undefined ? '' : frameSlot(target.chatId, video, at!);
  const [history, setHistory] = useState(() => keptNotes.get(key) ?? startHistory<Note[]>([]));
  // read while rendering: the dialog takes the focus in an effect. A button that is gone by the close takes none.
  const [previous] = useState(() => document.activeElement as HTMLElement);
  const askedFrom = useRef<HTMLElement>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState<Note | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const gestures = useRef(0);
  const focusNext = useRef<string | null>(null);
  const adding = useRef<{ stopped: boolean } | null>(null);
  const notes = history.present;

  useEffect(() => {
    if (history.present.length || history.past.length) keptNotes.set(key, history);
    if (!slot) return;
    if (history.present.length) keptFrames.set(slot, { at: at!, url: src });
    else keptFrames.delete(slot);
  }, [history, key, slot, at, src]);
  useEffect(() => () => previous.focus({ preventScroll: true }), [previous]);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    dialog.current!.querySelector<HTMLElement>(`[data-note="${id}"]`)!.focus({ preventScroll: true });
  });
  // the dialog keeps the keyboard when what had it is removed or disabled, and takes it on opening
  useEffect(() => {
    const on = document.activeElement as HTMLButtonElement;
    if (on.disabled || !dialog.current!.contains(on)) dialog.current!.focus({ preventScroll: true });
  });

  const change = (next: Note[], tag?: string) => setHistory((h) => commit(h, next, tag));
  const update = (note: Note, tag?: string) => {
    const next = notes.map((n) => (n.id === note.id && !sameNote(n, note) ? note : n));
    if (next.some((n, i) => n !== notes[i])) change(next, tag);
  };
  const add = (note: Note, focus: 'text' | 'mark') => {
    change([...notes, note]);
    focusNext.current = `${focus}-${note.id}`;
  };
  const remove = (id: string) => {
    const index = notes.findIndex((n) => n.id === id);
    const rest = notes.filter((n) => n.id !== id);
    change(rest);
    const next = rest[Math.min(index, rest.length - 1)];
    if (next) focusNext.current = `mark-${next.id}`;
  };
  const forget = () => {
    keptNotes.delete(key);
    keptFrames.delete(slot);
  };
  const discard = () => {
    forget();
    onClose();
  };
  const ask = () => {
    askedFrom.current = document.activeElement as HTMLElement;
    setAsking(true);
  };
  const keepEditing = () => {
    // the pin or field that was chosen; a bar button is gone by now, and the dialog takes the keyboard
    askedFrom.current!.focus({ preventScroll: true });
    setAsking(false);
  };
  const stopAdding = () => {
    adding.current!.stopped = true;
    adding.current = null;
    setBusy(false);
  };
  const cancel = () => {
    if (busy) stopAdding();
    else if (notes.length) ask();
    else discard();
  };

  const keys = useRef<(e: KeyboardEvent) => void>(null);
  keys.current = (e) => {
    if (imeComposing(e)) return;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Tab') {
      stop();
      const all = [...dialog.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input')].filter((el) => !el.closest('[inert]'));
      const from = all.indexOf(document.activeElement as HTMLElement);
      const to = from < 0 && e.shiftKey ? all.length - 1 : (from + (e.shiftKey ? -1 : 1) + all.length) % all.length;
      all[to].focus();
    } else if (e.key === 'Escape') {
      stop();
      if (asking) keepEditing();
      else cancel();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      stop();
      if (!busy) setHistory(e.shiftKey ? redo : undo);
    }
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current!(e);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);

  const onMarkKey = (e: ReactKeyboardEvent, note: Note) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(note.id);
      return;
    }
    const arrow = ARROWS[e.key];
    if (!arrow) return;
    e.preventDefault();
    const [dx, dy] = [arrow[0] * STEP, arrow[1] * STEP];
    // a held key is one step, like a drag
    const tag = `keys-${e.repeat ? gestures.current : ++gestures.current}`;
    if (e.shiftKey && note.w !== undefined) update(sizeNote(note as Note & { w: number; h: number }, note.w + dx, note.h! + dy), tag);
    else update(placeNote(note, note.x + dx, note.y + dy), tag);
  };

  const press = (e: PointerEvent, note?: Note) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    surface.current!.setPointerCapture?.(e.pointerId);
    const from = pointOn(e, surface.current!);
    const base = { from, client: { x: e.clientX, y: e.clientY }, dragged: false };
    drag.current = note
      ? { ...base, id: note.id, grab: { x: from.x - note.x, y: from.y - note.y }, tag: `drag-${++gestures.current}` }
      : base;
    if (note) (e.currentTarget as HTMLElement).focus({ preventScroll: true });
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.dragged ||= Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) > 4;
    if (!d.dragged) return;
    const to = pointOn(e, surface.current!);
    if (d.id === undefined) setBox(drawnNote(d.from, to, true, 'drawing'));
    else {
      const note = notes.find((n) => n.id === d.id);
      // undone or deleted by a key while still held
      if (note) update(placeNote(note, to.x - d.grab.x, to.y - d.grab.y), d.tag);
    }
  };
  const release = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setBox(null);
    if (d && d.id === undefined) add(drawnNote(d.from, pointOn(e, surface.current!), d.dragged, crypto.randomUUID()), 'text');
  };

  const addToMessage = async () => {
    if (adding.current) return;
    const run = { stopped: false };
    adding.current = run;
    setBusy(true);
    const done = await addNotes({ chatId: target.chatId, src, name, notes, at, stopped: () => run.stopped });
    if (run.stopped) return;
    adding.current = null;
    setBusy(false);
    if (!done) return;
    // left and opened again meanwhile: what was written since stays
    if (keptNotes.get(key) === history) forget();
    onAdded();
  };

  const mark = (note: Note, n: number) => (
    <button
      type="button"
      className="picture-note-mark"
      data-note={`mark-${note.id}`}
      style={{ background: NOTE_MARK.fill, borderColor: NOTE_MARK.edge, color: NOTE_MARK.edge, outlineColor: NOTE_MARK.shade }}
      aria-label={`Note ${n}, ${note.w === undefined ? 'pin' : 'box'}${note.text ? `: ${note.text}` : ''}`}
      onPointerDown={(e) => press(e, note)}
      onKeyDown={(e) => onMarkKey(e, note)}
    >
      {n}
    </button>
  );
  const frame = (note: Note) => ({
    left: percent(note.x),
    top: percent(note.y),
    width: percent(note.w!),
    height: percent(note.h!),
    borderColor: NOTE_MARK.fill,
    boxShadow: `0 0 0 1px ${NOTE_MARK.edge}, 0 0 0 2px ${NOTE_MARK.shade}, inset 0 0 0 1px ${NOTE_MARK.edge}`,
  });
  const centred = (size?: number) => ({ id: crypto.randomUUID(), x: 0.5 - (size ?? 0) / 2, y: 0.5 - (size ?? 0) / 2, text: '' });

  return createPortal(
    <div className="picture-notes" role="dialog" aria-modal="true" aria-label={`Notes on ${name}`} ref={dialog} tabIndex={-1}>
      <div className="picture-notes-bar">
        {/* keyed: a button must not turn into another one under the keyboard */}
        {asking ? (
          <Fragment key="asking">
            <span role="alert">Discard your notes?</span>
            <span className="picture-notes-space" />
            <button type="button" className="btn-pill" onClick={discard}>
              Discard
            </button>
            <button type="button" className="btn-white" onClick={keepEditing}>
              Keep editing
            </button>
          </Fragment>
        ) : (
          <Fragment key="editing">
            <button type="button" className="btn-pill" disabled={busy} onClick={() => add(centred(), 'mark')}>
              Add pin
            </button>
            <button type="button" className="btn-pill" disabled={busy} onClick={() => add({ ...centred(0.2), w: 0.2, h: 0.2 }, 'mark')}>
              Add box
            </button>
            <button type="button" className="btn-pill" disabled={busy || !history.past.length} onClick={() => setHistory(undo)}>
              Undo
            </button>
            <button type="button" className="btn-pill" disabled={busy || !history.future.length} onClick={() => setHistory(redo)}>
              Redo
            </button>
            <span className="picture-notes-space" />
            <button type="button" className="btn-pill" onClick={cancel}>
              Cancel
            </button>
            <button type="button" className="btn-white" disabled={!notes.length || busy} onClick={addToMessage}>
              Add to message
            </button>
          </Fragment>
        )}
      </div>
      <div className="picture-notes-body" inert={busy}>
        <div className="picture-notes-stage">
          <div
            className="picture-notes-surface"
            ref={surface}
            onPointerDown={(e) => press(e)}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={() => {
              drag.current = null;
              setBox(null);
            }}
          >
            <img src={src} alt={name} draggable={false} />
            {notes.map((note, i) =>
              note.w === undefined ? (
                <span key={note.id} className="picture-note pin" style={{ left: percent(note.x), top: percent(note.y) }}>
                  {mark(note, i + 1)}
                </span>
              ) : (
                <span key={note.id} className="picture-note box" style={frame(note)}>
                  {mark(note, i + 1)}
                </span>
              ),
            )}
            {box && <span className="picture-note box" style={frame(box)} />}
          </div>
        </div>
        <ol className="picture-notes-list" aria-label="Notes">
          {notes.length === 0 && <li className="picture-notes-hint">Click to place a pin, drag to draw a box.</li>}
          {notes.map((note, i) => (
            <li key={note.id}>
              <span className="picture-notes-number">{i + 1}</span>
              <input
                data-note={`text-${note.id}`}
                value={note.text}
                maxLength={500}
                placeholder="Note"
                aria-label={`Text of note ${i + 1}`}
                onChange={(e) => update({ ...note, text: e.target.value }, `text-${note.id}`)}
              />
              <button type="button" className="icon-btn" aria-label={`Delete note ${i + 1}`} onClick={() => remove(note.id)}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>,
    document.body,
  );
}
