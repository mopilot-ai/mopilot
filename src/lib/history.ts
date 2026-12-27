// Undo and redo over a value: what was, what is, what was undone; changes under one tag are one step.
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  tag?: string;
}

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** `tag`: the gesture or field the change belongs to; further changes under it replace it instead of adding a step. */
export function commit<T>(h: History<T>, present: T, tag?: string): History<T> {
  const same = tag !== undefined && tag === h.tag;
  return { past: same ? h.past : [...h.past, h.present], present, future: [], tag };
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
