import MarkdownIt from 'markdown-it'
import cjkFriendly from 'markdown-it-cjk-friendly'
import footnote from 'markdown-it-footnote'
import type { AlignType, Parent, PhrasingContent, Root, RootContent, Table } from 'mdast'
import remend from 'remend'
import { codeNode, type Token } from './code-nodes'
import { readTaskMarker } from './list-item-markers'
import { plainText } from './plain-text'
import { mobileMarkdownMath, type MathEnv } from './math'
import {
  displayFormulas,
  inlineMathNode,
  mathBlockNode,
  mathClosed,
  mathFenceNode,
  withoutMath
} from './math-nodes'
import { endLinkifyUrlsAtProsePunctuation } from './linkify-boundary'
import { applyReplyLinkRules } from '../../../../src/ui/render/linkRules'

// Match desktop CommonMark/GFM tables, strikethrough, autolinks, footnotes and CJK emphasis using phone-efficient parser.
// `html: false`: a tag in the text is text, so raw HTML is never an element, a script or a request.
const markdown = new MarkdownIt({ html: false, linkify: true })
  .use(footnote)
  .use(cjkFriendly)
  .use(mobileMarkdownMath)
// Every href parses as a link, file: included; the renderer decides which ones a tap may open.
markdown.validateLink = () => true
endLinkifyUrlsAtProsePunctuation(markdown.linkify)
applyReplyLinkRules(markdown)

const PATH_FLANK = /[\w\\/]/
const LINE_BREAK_TAG = /(<br\s*\/?>)/i
const CLOSING_TOKENS = new Set([
  'paragraph_close',
  'heading_close',
  'blockquote_close',
  'bullet_list_close',
  'ordered_list_close',
  'list_item_close',
  'table_close',
  'tr_close',
  'th_close',
  'td_close',
  'footnote_close'
])

function pushText(nodes: PhrasingContent[], value: string): void {
  if (!value) {
    return
  }
  const previous = nodes.at(-1)
  if (previous?.type === 'text') {
    previous.value += value
  } else {
    nodes.push({ type: 'text', value })
  }
}

/** Text with each `<br>` a line break (the one tag models write in table cells), the rest as typed. */
function pushTextWithBreaks(nodes: PhrasingContent[], value: string): void {
  value.split(LINE_BREAK_TAG).forEach((piece, index) => {
    if (index % 2 === 1) {
      nodes.push({ type: 'break' })
    } else {
      pushText(nodes, piece)
    }
  })
}

/** Inline tokens up to `close`, and the index of that closing token. */
function phrasing(
  tokens: readonly Token[],
  start: number,
  close?: string
): { nodes: PhrasingContent[]; next: number } {
  const nodes: PhrasingContent[] = []
  let index = start
  while (index < tokens.length && tokens[index]!.type !== close) {
    const token = tokens[index]!
    index += 1
    if (token.type === 'text') {
      pushTextWithBreaks(nodes, token.content)
    } else if (token.type === 'softbreak') {
      pushText(nodes, '\n')
    } else if (token.type === 'hardbreak') {
      nodes.push({ type: 'break' })
    } else if (token.type === 'code_inline') {
      nodes.push({ type: 'inlineCode', value: token.content })
    } else if (token.type === 'image') {
      // the description as words: `content` is its source, which would show the address of a link or picture inside it
      const alt = phrasing(token.children!, 0).nodes.map(plainText).join('')
      nodes.push({ type: 'image', url: token.attrGet('src')!, alt: alt || null })
    } else if (token.type === 'math_inline') {
      nodes.push(inlineMathNode(token))
    } else if (token.type === 'footnote_ref') {
      const label = String(token.meta.label)
      nodes.push({ type: 'footnoteReference', identifier: label, label })
    } else if (token.nesting === 1) {
      const inner = phrasing(tokens, index, token.type.replace(/_open$/, '_close'))
      index = inner.next + 1
      const previous = nodes.at(-1)
      const before = previous?.type === 'text' ? previous.value.slice(-1) : ''
      const after = tokens[index]?.type === 'text' ? (tokens[index]?.content[0] ?? '') : ''
      if (token.type === 'link_open') {
        nodes.push({
          type: 'link',
          url: token.attrGet('href')!,
          children: withoutMath(inner.nodes)
        })
      } else if (
        // Keep underscore emphasis literal beside path separators so a/__tests__/x.ts remains whole/tappable.
        token.markup.startsWith('_') &&
        (PATH_FLANK.test(before) || PATH_FLANK.test(after))
      ) {
        const literal = inner.nodes.map(plainText).join('')
        pushText(nodes, `${token.markup}${literal}${token.markup}`)
      } else if (token.type === 'strong_open') {
        nodes.push({ type: 'strong', children: inner.nodes })
      } else if (token.type === 'em_open') {
        nodes.push({ type: 'emphasis', children: inner.nodes })
      } else {
        nodes.push({ type: 'delete', children: inner.nodes })
      }
    }
  }
  return { nodes, next: index }
}

function alignOf(token: Token): AlignType {
  const align = /text-align:\s*(left|right|center)/.exec(token.attrGet('style') ?? '')?.[1]
  return (align ?? null) as AlignType
}

/** markdown-it's flat token stream as the mdast tree the renderer draws. */
function toTree(tokens: readonly Token[], source: string): Root {
  const root: Root = { type: 'root', children: [] }
  const lines = source.split('\n')
  const stack: Parent[] = [root]
  let table: Table | undefined
  const open = (node: Parent & RootContent): void => {
    stack.at(-1)!.children.push(node)
    stack.push(node)
  }
  for (const token of tokens) {
    const parent = stack.at(-1)!
    switch (token.type) {
      case 'paragraph_open':
        open({ type: 'paragraph', children: [] })
        break
      case 'heading_open':
        open({
          type: 'heading',
          depth: Number(token.tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6,
          children: []
        })
        break
      case 'blockquote_open':
        open({ type: 'blockquote', children: [] })
        break
      case 'bullet_list_open':
      case 'ordered_list_open':
        open({
          type: 'list',
          ordered: token.type === 'ordered_list_open',
          start: Number(token.attrGet('start') ?? 1),
          children: []
        })
        break
      case 'list_item_open':
        open({ type: 'listItem', checked: null, children: [] })
        break
      case 'table_open':
        table = { type: 'table', align: [], children: [] }
        open(table)
        break
      case 'tr_open':
        open({ type: 'tableRow', children: [] })
        break
      case 'th_open':
      case 'td_open':
        if (token.type === 'th_open') {
          table?.align?.push(alignOf(token))
        }
        open({ type: 'tableCell', children: [] })
        break
      case 'footnote_open': {
        const label = String(token.meta.label)
        open({ type: 'footnoteDefinition', identifier: label, label, children: [] })
        break
      }
      case 'inline':
        parent.children.push(...phrasing(token.children!, 0).nodes)
        break
      case 'fence':
      case 'code_block':
        parent.children.push(mathFenceNode(codeNode(token, lines)))
        break
      case 'math_block':
        parent.children.push(mathBlockNode(token))
        break
      case 'hr':
        parent.children.push({ type: 'thematicBreak' })
        break
      default:
        if (CLOSING_TOKENS.has(token.type)) {
          const container = stack.at(-2)
          const closed = stack.pop()
          if (closed?.type === 'listItem') {
            readTaskMarker(closed)
          } else if (closed?.type === 'paragraph' && container) {
            displayFormulas(container, closed)
          }
        }
    }
  }
  return root
}

/** The text with the markup its last top-level block leaves open closed, as desktop closes it.
 *  Only that block: a lone `*` earlier in the reply is no opener, and remend would close it. */
function withLastBlockClosed(source: string, tokens: readonly Token[]): string {
  const last = tokens.findLast((token) => token.level === 0 && token.map)
  const lastBlock = last?.map?.[0] ?? 0
  const lines = source.split('\n')
  const tail = lines.slice(lastBlock).join('\n')
  // Like desktop, unfinished math stays as typed: remend would rewrite TeX as Markdown.
  const tailTokens = last ? tokens.slice(tokens.indexOf(last)) : []
  if (tailTokens.some((token) => !mathClosed(token)) || /\\[[(]/.test(tail)) {
    return source
  }
  const closed = remend(tail, { linkMode: 'text-only', katex: false })
  return closed === tail ? source : [...lines.slice(0, lastBlock), closed].join('\n')
}

/** `growing`: the text is still arriving, so markup its end leaves open is closed first, instead
 *  of flashing raw markers and half-written links. Chat's `\(` and `\[` math is read too.
 *  `parsed`: the source's tokens and their env, when the caller has read them already. */
export function parseMobileMarkdownTree(
  source: string,
  growing: boolean,
  parsed?: { env: MathEnv; tokens: readonly Token[] }
): Root {
  const env: MathEnv = parsed?.env ?? {}
  let tokens = parsed?.tokens ?? markdown.parse(source, env)
  let text = source
  if (growing) {
    text = withLastBlockClosed(source, tokens)
    tokens = text === source ? tokens : markdown.parse(text, env)
  }
  return toTree(tokens, text)
}

/** markdown-it's tokens for the text, as every parse here reads them. */
export const markdownTokens = (source: string, env: MathEnv): Token[] => markdown.parse(source, env)
