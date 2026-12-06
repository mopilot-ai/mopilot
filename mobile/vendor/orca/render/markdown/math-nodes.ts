import type { Code, Parent, PhrasingContent, RootContent } from 'mdast'
import {
  isDisplayMathOpener,
  markdownMathCloser
} from './math-rules'
import type { Token } from './code-nodes'

// The mdast nodes mobile-markdown-math's tokens become, shaped like desktop chat's math nodes.

/** Whether the formula's closing delimiter arrived; only a streaming block can lack one. */
export function mathClosed(token: Token): boolean {
  const meta: unknown = token.meta
  return !(typeof meta === 'object' && meta !== null && 'closed' in meta && meta.closed === false)
}

/** A formula as authored, delimiters included. */
function mathSource(token: Token): string {
  const closer = mathClosed(token) ? markdownMathCloser(token.markup) : ''
  return `${token.markup}${token.content}${closer}`
}

export function inlineMathNode(token: Token): PhrasingContent {
  return {
    type: 'inlineMath',
    value: token.content.trim(),
    display: isDisplayMathOpener(token.markup),
    source: mathSource(token)
  }
}

export function mathBlockNode(token: Token): RootContent {
  return mathClosed(token)
    ? { type: 'math', value: token.content.trim(), source: mathSource(token) }
    : // An unclosed block is still streaming in; it stays as its source, as on desktop.
      { type: 'paragraph', children: [{ type: 'text', value: mathSource(token) }] }
}

/** Only an authored closing fence makes a math fence a formula. */
export function mathFenceNode(code: Code & { closed: boolean }): RootContent {
  return code.lang === 'math' && code.closed
    ? { type: 'math', value: code.value, source: code.value }
    : code
}

/** Link labels keep formulas as their source, as desktop does. */
export function withoutMath(nodes: PhrasingContent[]): PhrasingContent[] {
  return nodes.map((node) => {
    if (node.type === 'inlineMath') {
      return { type: 'text', value: node.source }
    }
    if ('children' in node) {
      node.children = withoutMath(node.children)
    }
    return node
  })
}

/** A paragraph of nothing but `$$`/`\[` formulas shows each as a display formula, as on desktop. */
export function displayFormulas(parent: Parent, paragraph: Parent): void {
  const formulas = paragraph.children.filter((child) => child.type === 'inlineMath')
  const alone = paragraph.children.every(
    (child) =>
      (child.type === 'inlineMath' && child.display) ||
      child.type === 'break' ||
      (child.type === 'text' && !child.value.trim())
  )
  if (formulas.length > 0 && alone && parent.children.at(-1) === paragraph) {
    parent.children.splice(
      -1,
      1,
      ...formulas.map((formula): RootContent => ({
        type: 'math',
        value: formula.value,
        source: formula.source
      }))
    )
  }
}
