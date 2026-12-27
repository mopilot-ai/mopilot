// Whether two blocks show the same: the transcript is built again on every event, and a block that did not change must not be drawn again (#4986).
import type { Block } from './toolRuns';

type Fields = Record<string, unknown>;
/** Two values that say the same: equal, or lists of equal values. */
const sameValue = (a: unknown, b: unknown) =>
  Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => Object.is(value, b[i])));
/** Two rows with the same fields, whether or not they are the same object: the transcript is built again on every event, and a row that did not change must not be drawn again (#4986). */
export const sameRow = (a: object, b: object) => {
  const x = a as Fields;
  const y = b as Fields;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => sameValue(x[key], y[key]));
};
/** Two blocks that show the same: a row's fields, or a run's key, running flag and each step's fields. */
export const sameBlock = (a: Block, b: Block) =>
  a === b ||
  (a.type === 'run'
    ? b.type === 'run' &&
      a.key === b.key &&
      a.running === b.running &&
      a.steps.length === b.steps.length &&
      a.steps.every((step, i) => sameRow(step, b.steps[i]))
    : b.type === 'row' && sameRow(a.row, b.row));
