// A step's detail as the computer sends it ("Input (preview)…", "Result (preview)…") read back into what a person wants to see: the command or the call's fields, and what came of it.
export type StepDetail = {
  /** The command a step ran, as it was typed. */
  command: string | null;
  /** The fields of a call that is no command, one on each line. */
  input: string | null;
  result: string | null;
};

const INPUT = 'Input (preview)\n';
const RESULT = 'Result (preview)\n';

/** A call's fields, one on each line: "path: src/a.ts". */
const fieldsOf = (value: object) =>
  Object.entries(value)
    .map(([name, field]) => `${name}: ${typeof field === 'string' ? field : JSON.stringify(field)}`)
    .join('\n');

/** The input as it was given; the computer sends it as JSON, cut when it is long, and a cut one is shown as it came. */
function inputOf(json: string): Pick<StepDetail, 'command' | 'input'> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { command: null, input: json };
  }
  if (typeof value === 'string') return { command: value || null, input: null };
  return { command: null, input: value && typeof value === 'object' ? fieldsOf(value) || null : json };
}

/** What a step's detail holds; text that is not in the computer's two parts is a result. */
export function stepDetail(detail: string | undefined): StepDetail {
  if (!detail) return { command: null, input: null, result: null };
  if (!detail.startsWith(INPUT))
    return { command: null, input: null, result: detail.startsWith(RESULT) ? detail.slice(RESULT.length) : detail };
  const at = detail.indexOf(`\n\n${RESULT}`);
  return {
    ...inputOf(detail.slice(INPUT.length, at < 0 ? undefined : at)),
    result: at < 0 ? null : detail.slice(at + 2 + RESULT.length) || null,
  };
}
