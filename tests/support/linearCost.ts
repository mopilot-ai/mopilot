// What a Linear GraphQL query costs, by the rule in Linear's docs (linear.app/developers/rate-limiting): a property is 0.1 point, an object 1, and a connection multiplies what it holds by its page size, 50 when it names none. A stand-in for Linear answers any query; the real one refuses a dearer one than LINEAR_MAX_COST every time.

export const LINEAR_MAX_COST = 10_000;

/** The points of a query or mutation (no fragments, no aliases: MoPilot sends none). */
export function linearCost(query: string): number {
  const tokens = query.replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/\w+|\S/g) ?? [];
  let at = 0;
  /** Steps over an argument list and says what it held. */
  const args = () => {
    const from = at;
    for (let depth = 0; ; at += 1) {
      if (tokens[at] === '(') depth += 1;
      else if (tokens[at] === ')' && (depth -= 1) === 0) break;
      whole(at < tokens.length, query);
    }
    at += 1;
    return tokens.slice(from, at).join(' ');
  };
  /** The points of one `{ … }`, whose `nodes` are counted `page` times, and whether it had any (it is a connection then). */
  const selection = (page: number): { points: number; connection: boolean } => {
    let points = 0;
    let connection = false;
    for (at += 1; tokens[at] !== '}'; ) {
      whole(at < tokens.length, query);
      const name = tokens[at];
      at += 1;
      const size = tokens[at] === '(' ? Number(/\b(?:first|last) : (\d+)/.exec(args())?.[1] ?? 50) : 50;
      if (tokens[at] !== '{') {
        points += 0.1;
        continue;
      }
      const inner = selection(size);
      if (name === 'nodes') {
        connection = true;
        points += page * (1 + inner.points);
      } else points += inner.points + (inner.connection ? 0 : 1);
    }
    at += 1;
    return { points, connection };
  };
  // the operation's name and variables come before its first brace
  while (tokens[at] !== '{') {
    whole(at < tokens.length, query);
    if (tokens[at] === '(') args();
    else at += 1;
  }
  return Math.ceil(Number(selection(50).points.toFixed(6)));
}

function whole(ok: boolean, query: string): void {
  if (!ok) throw new Error(`Not a whole query: ${query}`);
}
