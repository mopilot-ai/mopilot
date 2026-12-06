import { common, createLowlight } from 'lowlight'

export type MobileSyntaxTokenKind =
  | 'plain'
  | 'comment'
  | 'keyword'
  | 'string'
  | 'number'
  | 'type'
  | 'function'
  | 'variable'
  | 'meta'
  | 'tag'

export type MobileSyntaxSegment = {
  text: string
  kind: MobileSyntaxTokenKind
}

type LowlightNode = {
  type: string
  /** a text node's text */
  value: string
  /** an element's classes and content */
  properties: {
    className: string[]
  }
  children: LowlightNode[]
}

// Built on the first highlight: building every grammar at import would cost the app's start.
let instance: ReturnType<typeof createLowlight> | null = null
function getLowlight(): ReturnType<typeof createLowlight> {
  instance ??= createLowlight(common)
  return instance
}
const MAX_FILE_HIGHLIGHT_CHARS = 48_000
const MAX_FILE_HIGHLIGHT_SEGMENTS = 3_000

// A Map, not an object: fence tags are agent text, and `constructor` must not resolve.
const LANGUAGE_ALIASES = new Map([
  ['javascriptreact', 'javascript'],
  ['jsx', 'javascript'],
  ['typescriptreact', 'typescript'],
  ['tsx', 'typescript'],
  ['sh', 'bash'],
  ['shell', 'bash'],
  ['shellscript', 'bash'],
  ['zsh', 'bash'],
  ['fish', 'bash'],
  ['yml', 'yaml'],
  ['cuda-cpp', 'cpp'],
  ['glimmer-js', 'javascript'],
  ['glimmer-ts', 'typescript'],
  // lowlight has no dotenv grammar; ini covers KEY=value and # comments.
  ['dotenv', 'ini'],
  // HCL assignments, strings and comments use the bundled ini grammar on mobile.
  ['hcl', 'ini']
])

export function highlightMobileCode(
  code: string,
  language: string,
  maxHighlightChars = MAX_FILE_HIGHLIGHT_CHARS,
  maxHighlightSegments = MAX_FILE_HIGHLIGHT_SEGMENTS
): { segments: MobileSyntaxSegment[]; highlighted: boolean } {
  if (code.length === 0) {
    return { segments: [{ text: '', kind: 'plain' }], highlighted: false }
  }

  const normalizedLanguage = LANGUAGE_ALIASES.get(language) ?? language
  const engine = getLowlight()
  if (!engine.registered(normalizedLanguage) || normalizedLanguage === 'plaintext') {
    return { segments: [{ text: code, kind: 'plain' }], highlighted: false }
  }

  const highlightLength = getHighlightBoundary(code, maxHighlightChars)
  const highlightedCode = code.slice(0, highlightLength)
  try {
    const tree = engine.highlight(normalizedLanguage, highlightedCode) as unknown as LowlightNode
    const segments: MobileSyntaxSegment[] = []
    flattenLowlightNodesInto(tree.children, 'plain', segments)
    if (segments.length > maxHighlightSegments) {
      return { segments: [{ text: code, kind: 'plain' }], highlighted: false }
    }
    if (highlightLength < code.length) {
      appendSegmentText(segments, code.slice(highlightLength), 'plain')
    }
    return { segments, highlighted: true }
  } catch {
    return { segments: [{ text: code, kind: 'plain' }], highlighted: false }
  }
}

function getHighlightBoundary(code: string, maxHighlightChars: number): number {
  if (code.length <= maxHighlightChars) {
    return code.length
  }
  const boundary = code.lastIndexOf('\n', maxHighlightChars)
  return boundary > 0 ? boundary + 1 : maxHighlightChars
}

function flattenLowlightNodesInto(
  nodes: LowlightNode[],
  inheritedKind: MobileSyntaxTokenKind,
  out: MobileSyntaxSegment[]
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      appendSegmentText(out, node.value, inheritedKind)
      continue
    }
    flattenLowlightNodesInto(node.children, tokenKindForClasses(node.properties.className) ?? inheritedKind, out)
  }
}

function tokenKindForClasses(className: string[]): MobileSyntaxTokenKind | null {
  const tokens = new Set(className.map((value) => value.replace(/^hljs-/, '')))
  // Buckets follow highlight.js's GitHub theme, except `attr` (JSON/YAML keys) is green as on github.com.
  if (tokens.has('subst')) {
    return 'plain'
  }
  if (hasAny(tokens, ['comment', 'quote'])) {
    return 'comment'
  }
  if (hasAny(tokens, ['keyword', 'doctag', 'template-tag', 'language_'])) {
    return 'keyword'
  }
  if (hasAny(tokens, ['name', 'selector-tag', 'selector-pseudo', 'attr'])) {
    return 'tag'
  }
  if (hasAny(tokens, ['string', 'regexp', 'symbol', 'bullet'])) {
    return 'string'
  }
  if (hasAny(tokens, ['number', 'literal', 'attribute', 'selector-class', 'selector-id'])) {
    return 'number'
  }
  if (hasAny(tokens, ['type', 'built_in'])) {
    return 'type'
  }
  if (hasAny(tokens, ['title', 'function'])) {
    return 'function'
  }
  if (hasAny(tokens, ['variable', 'template-variable'])) {
    return 'variable'
  }
  if (hasAny(tokens, ['meta', 'section'])) {
    return 'meta'
  }
  return null
}

function hasAny(values: Set<string>, candidates: string[]): boolean {
  return candidates.some((candidate) => values.has(candidate))
}

function appendSegmentText(segments: MobileSyntaxSegment[], text: string, kind: MobileSyntaxTokenKind): void {
  const previous = segments.at(-1)
  if (previous?.kind === kind) {
    previous.text += text
    return
  }
  segments.push({ text, kind })
}
