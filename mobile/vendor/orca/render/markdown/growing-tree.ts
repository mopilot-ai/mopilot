import type { Root, RootContent } from 'mdast'
import type { Token } from './code-nodes'
import type { MathEnv } from './math'
import { markdownTokens, parseMobileMarkdownTree } from './tree'

/** One parse's finished blocks, kept for the next parse of the same text grown longer. */
export type MobileMarkdownTreeCache = {
  source: string
  /** Linked nodes of the blocks before `line`; text added later cannot change them. */
  settled: RootContent[]
  /** The first unfinished line, and where it starts in `source`. */
  line: number
  offset: number
}

const NOTHING_SETTLED = { settled: [], line: 0, offset: 0 }

/** Kinds of top-level block a later line can still join after a blank line. */
const CONTINUES_AFTER_BLANK = new Set(['bullet_list_open', 'ordered_list_open', 'code_block'])

/** The token index where the last finished block ends (0: none yet): before a top-level block that has a blank line above it,
 *  under a block no later line can join, and above the block holding a waiting math opener. Text added later starts no earlier. */
function finishedSplit(tokens: readonly Token[], waitingMathLine = Infinity): number {
  let split = 0
  let above: Token | undefined
  for (const [index, token] of tokens.entries()) {
    if (token.level !== 0 || token.nesting === -1 || !token.map) {
      continue
    }
    if (above?.map && above.map[1] < token.map[0] && !CONTINUES_AFTER_BLANK.has(above.type)) {
      split = index
    }
    if (token.map[1] > waitingMathLine) {
      return split
    }
    above = token
  }
  return split
}

/** `parseMobileMarkdownTree` for text that grows by appending: blocks finished in an earlier parse
 *  keep their nodes, and only the text after them is parsed again. */
export function parseGrowingMobileMarkdownTree(
  previous: MobileMarkdownTreeCache | null,
  source: string,
  growing: boolean
): { root: Root; cache: MobileMarkdownTreeCache | null } {
  const whole = (parsed?: { env: MathEnv; tokens: readonly Token[] }) => {
    const root = parseMobileMarkdownTree(source, growing, parsed)
    return { root, cache: null }
  }
  // A lone \r ends a line for markdown-it but not for the line counting here.
  if (source.includes('\r')) {
    return whole()
  }
  const resume = previous !== null && source.startsWith(previous.source)
  let { settled, line, offset } = resume ? previous : NOTHING_SETTLED
  const env: MathEnv & { references?: unknown; footnotes?: unknown } = {}
  // only the unfinished tail is scanned: the finished lines above it are not read again
  const unfinished = offset === 0 ? source : source.slice(offset)
  const tokens = markdownTokens(unfinished, env)
  // Link reference definitions and footnotes reach across blocks; the next parse starts whole.
  if (env.references || env.footnotes) {
    return whole(line === 0 ? { env, tokens } : undefined)
  }
  const split = finishedSplit(tokens, env.waitingMathLine)
  if (split > 0) {
    const finished = parseMobileMarkdownTree(unfinished, false, {
      env,
      tokens: tokens.slice(0, split)
    })
    settled = [...settled, ...finished.children]
    const advanced = tokens[split]!.map![0]
    for (let step = 0; step < advanced; step += 1) {
      offset = source.indexOf('\n', offset) + 1
    }
    line += advanced
    // the new tail is read on its own, so its token lines start from its first line; it is a suffix of text just seen to hold no references
    const tail = parseMobileMarkdownTree(source.slice(offset), growing)
    return {
      root: { type: 'root', children: [...settled, ...tail.children] },
      cache: { source, settled, line, offset }
    }
  }
  const tail = parseMobileMarkdownTree(unfinished, growing, { env, tokens })
  return {
    root: { type: 'root', children: [...settled, ...tail.children] },
    cache: { source, settled, line, offset }
  }
}
