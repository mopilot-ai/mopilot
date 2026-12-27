// The transcript's blocks: the steps between two pieces of text are one run, and what a step is (a command, an edit, a search) and names; its words are toolWords.ts.
import type { Data, Row } from './thread';

/** The closed set of things a step can be; anything else is `other`, which is counted as a step. */
export type Kind = 'read' | 'search' | 'edit' | 'run' | 'web' | 'agent' | 'other';
const KINDS: readonly Kind[] = ['read', 'search', 'edit', 'run', 'web', 'agent', 'other'];
export type KeyedRow = Row & { key: string };
/** One block of the transcript: a row as it is, or the consecutive steps (one or more) between two pieces of text. */
export type Block = { type: 'row'; row: KeyedRow } | { type: 'run'; key: string; steps: KeyedRow[]; running: boolean };

const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as readonly string[]).includes(v);
const ms = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** The kind of a live thread item, from its type and (for commands) what the harness says the command did. */
export function kindOfItem(item: Data): Kind {
  if (item.type === 'fileChange') return 'edit';
  if (item.type === 'webSearch') return 'web';
  if (item.type === 'collabAgentToolCall') return 'agent';
  if (item.type !== 'commandExecution') return 'other';
  const first = Array.isArray(item.commandActions) ? (item.commandActions[0] as Data | undefined)?.type : undefined;
  return first === 'read' || first === 'listFiles' ? 'read' : first === 'search' ? 'search' : 'run';
}

/** The kind of a saved step row, which is only a line of text ("Ran npm test", "Editing a.ts", "Searched for x"). */
export function kindOfText(text: string): Kind {
  if (/^(?:Ran |Running )?(?:Read|LS) (?!the page)/.test(text)) return 'read';
  if (/^(?:Ran |Running )?(?:Grep|Glob) /.test(text)) return 'search';
  if (/^(?:Edited|Editing|Created|Creating|Couldn’t (?:edit|create)) /.test(text)) return 'edit';
  if (/^(?:Searched|Searching|Couldn’t search) (?:for |the web)/.test(text)) return 'web';
  if (/^(?:Ran|Running|Couldn’t run) (?:a|the) sub-agent/.test(text)) return 'agent';
  if (/^(?:Ran|Running) a script on the page/.test(text)) return 'other';
  return /^(?:Ran|Running) /.test(text) ? 'run' : 'other';
}

/** A command's own words arrive as its input: a step whose line is the agent's description of it ("Check the build") is a command all the same. */
const COMMAND_INPUT = /^Input \(preview\)\n"/;

/** A step row's kind and duration: what the row already carries, else what its item or text says. */
export function stepFacts(item: Data, text: string, live: boolean): { kind: Kind; ms: number | null } {
  if (live) return { kind: kindOfItem(item), ms: ms(item.durationMs) };
  const said = isKind(item.kind) ? item.kind : kindOfText(text);
  return {
    kind: said === 'other' && !isKind(item.kind) && typeof item.detail === 'string' && COMMAND_INPUT.test(item.detail) ? 'run' : said,
    ms: ms(item.ms),
  };
}

/** One step's own line. An agent that names its file tools as commands reads as what they do ("Ran Read a.ts" is "Read a.ts"). */
export function stepLine(text: string): string {
  const tool = /^(Ran|Running) (Read|LS|Grep|Glob) ([\s\S]+)$/.exec(text);
  if (!tool) return text;
  const [, tense, name, what] = tool;
  const [did, does] =
    name === 'Read' ? ['Read', 'Reading'] : name === 'LS' ? ['Listed', 'Listing'] : (['Searched for', 'Searching for'] as const);
  return `${tense === 'Ran' ? did : does} ${what}`;
}

/** How many files a run's lines name: "Edited a.md, b.html and 2 more" names four, and the same file edited twice is one. */
function filesOf(steps: readonly Row[]): number {
  const names = new Set<string>();
  let more = 0;
  for (const step of steps) {
    const what = stepLine(step.text).replace(
      /^(?:Read|Reading|Edited|Editing|Created|Creating|Listed|Listing|Couldn’t (?:edit|create)) /,
      '',
    );
    const rest = / and (\d+) more$/.exec(what);
    for (const name of (rest ? what.slice(0, rest.index) : what).split(', ')) names.add(name);
    more += rest ? Number(rest[1]) : 0;
  }
  return names.size + more;
}

/** What `steps`, all of one kind, count as: files for what reads or edits them, else the steps. */
export const countOf = (kind: Kind, steps: readonly Row[]) => (kind === 'read' || kind === 'edit' ? filesOf(steps) : steps.length);

/** The steps by kind, in the order the kinds first appear; what has no name of its own comes last. */
export function byKind(steps: readonly Row[]): [Kind, Row[]][] {
  const kinds = new Map<Kind, Row[]>();
  for (const step of steps) {
    const kind = step.kind ?? 'other';
    const known = kinds.get(kind);
    if (known) known.push(step);
    else kinds.set(kind, [step]);
  }
  return [...kinds].sort(([a], [b]) => Number(a === 'other') - Number(b === 'other'));
}

/** The steps of a run that are under way now. */
export const underWay = <R extends Row>(steps: readonly R[], running: boolean): R[] =>
  running ? steps.filter((step) => step.state === 'running') : [];

export const isStep = (row: Row) => row.role === 'step' || row.role === 'live';

/** The blocks already made, so a commit that did not change a row or a run hands the same block object on: a lone row names its block, a run's first step names the run. */
const rowBlocks = new WeakMap<KeyedRow, Extract<Block, { type: 'row' }>>();
const runBlocks = new WeakMap<KeyedRow, Extract<Block, { type: 'run' }>>();
function rowBlock(row: KeyedRow): Block {
  let block = rowBlocks.get(row);
  if (!block) rowBlocks.set(row, (block = { type: 'row', row }));
  return block;
}
function runBlock(steps: KeyedRow[], running: boolean): Block {
  const known = runBlocks.get(steps[0]);
  if (known && known.running === running && known.steps.length === steps.length && known.steps.every((step, i) => step === steps[i]))
    return known;
  const block = { type: 'run' as const, key: steps[0].key, steps, running };
  runBlocks.set(steps[0], block);
  return block;
}

/**
 * The transcript as blocks: the consecutive steps between two pieces of text are one run, whether there is one or many. A run is live
 * when it ends the transcript while the turn runs; a message of yours that waits under it (not taken by the computer yet) changes nothing of that.
 */
export function fold(rows: readonly KeyedRow[], opts: { running: boolean }): { blocks: Block[] } {
  const blocks: Block[] = [];
  const end = rows.findLastIndex((row) => !row.optimistic) + 1;
  for (let i = 0; i < rows.length; ) {
    if (!isStep(rows[i])) {
      blocks.push(rowBlock(rows[i++]));
      continue;
    }
    let next = i;
    while (next < rows.length && isStep(rows[next])) next++;
    blocks.push(runBlock(rows.slice(i, next), opts.running && next === end));
    i = next;
  }
  return { blocks };
}
