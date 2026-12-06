// What every phone renderer (markdown, code, diff, mermaid, katex) takes in and gives back (plan R7): strings and plain props, never the runtime, a theme hook or Orca's types, so each one is tested from props alone.
import type { RootContent, TableCell } from 'mdast';
import type { ReactNode } from 'react';

type Weight = '400' | '500' | '600' | '700';

/** The colours, fonts and sizes a renderer draws with; the screen that mounts it maps the app theme to this. */
export type RenderTheme = {
  ink: string;
  inkMuted: string;
  inkFaint: string;
  link: string;
  line: string;
  surface: string;
  sunken: string;
  codeInk: string;
  codeBg: string;
  quoteBar: string;
  addBg: string;
  delBg: string;
  /** syntax colours by highlight class (`keyword`, `string`, `comment`, `number`, `title`, `built_in`...), the rest read as `codeInk` */
  syntax: Readonly<Record<string, string>>;
  fonts: { sans: string; serif: string; mono: string };
  /** point sizes of the running text, the small text and code */
  sizes: {
    body: number;
    small: number;
    code: number;
    /** the sans body of a card and its leading (`body` and a leading of its own when absent) */
    sans?: number;
    sansLine?: number;
    /** the leading of inline code (the running text's own when absent) */
    smallLine?: number;
  };
  /** the weights the renderers use */
  weights: { regular: Weight; semibold: Weight };
  /** a heading's size, line height and weight by depth 1 to 6: the type scale's own steps */
  headings: Readonly<Record<number, { fontSize: number; lineHeight: number; fontWeight: Weight }>>;
  dark: boolean;
};

/** Words a renderer shows or speaks; the screen supplies them (English now, i18n later). `{n}` is replaced by a number. */
export type RenderStrings = {
  copy: string;
  copied: string;
  /** spoken for a code block: "Code block, {n} lines" */
  codeBlock: string;
  codeBlockLanguage: string;
  /** spoken for a drawing that has no alt text */
  image: string;
  imageNamed: string;
  /** spoken for a diagram and a formula that fell back to their source */
  diagram: string;
  formula: string;
  diagramFailed: string;
  /** a diff file header and its parts: "Lines added: {n}", "Lines removed: {n}" */
  diffAdded: string;
  diffRemoved: string;
  diffHunk: string;
  /** a diff line as it is spoken ({n} its number, {text} its text), the button that shows more of a long diff, and a file with no text */
  diffLineAdded: string;
  diffLineRemoved: string;
  diffLine: string;
  diffMore: string;
  diffBinary: string;
};

/** The English words, for tests and for a screen before i18n lands. */
export const RENDER_STRINGS: RenderStrings = {
  copy: 'Copy',
  copied: 'Copied',
  codeBlock: 'Code block, lines: {n}',
  codeBlockLanguage: '{lang} code block, lines: {n}',
  image: 'Image',
  imageNamed: 'Image: {alt}',
  diagram: 'Diagram',
  formula: 'Formula',
  diagramFailed: 'This diagram could not be drawn. Its source is shown instead.',
  diffAdded: 'Lines added: {n}',
  diffRemoved: 'Lines removed: {n}',
  diffHunk: 'Lines {from} to {to}',
  diffLineAdded: 'Added line {n}: {text}',
  diffLineRemoved: 'Removed line {n}: {text}',
  diffLine: 'Line {n}: {text}',
  diffMore: 'Show more ({n})',
  diffBinary: 'Binary file, no text diff',
};

/** Fill `{name}` slots of a string. */
export const say = (text: string, slots: Record<string, string | number> = {}): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in slots ? String(slots[name]) : whole));

/** What a renderer asks its screen to do; nothing here is called until the person taps. */
export type RenderActions = {
  /** a link was tapped: the screen decides (a chat link opens in the app, any other goes to the system). Never called without a tap. */
  openLink: (url: string) => void;
  /** an image was tapped */
  openImage?: (uri: string, alt: string) => void;
  /** Copy was tapped on a code block */
  copy?: (text: string) => void;
  /** a link was held: the screen's menu (Open, Copy link). Where it is given, a link that cannot be opened is still a link to copy. */
  linkMenu?: (url: string) => void;
};

/** Which block a long press was on. */
export type BlockKind = 'code' | 'table' | 'block';

/** VoiceOver actions a block carries. */
export type BlockA11y = {
  accessibilityActions: { name: string; label: string }[];
  onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => void;
};

/** In-place selection as the screen provides it: native text views for runs of prose and for table cells, and who answers a long press. */
export type NativeProse = {
  /** whether a block can be part of a native run */
  fits: (node: RootContent) => boolean;
  /** `fallback` is the same blocks as React draws them, held until the native view has measured its text */
  run: (blocks: RootContent[], fallback: ReactNode) => ReactNode;
  cell: (
    cell: TableCell,
    header: boolean,
    align: 'left' | 'right' | 'center' | null | undefined,
    openTable: () => void,
    fallback: ReactNode,
  ) => ReactNode;
  /** a long press beside the runs: opens the app's menu unless a native view under the finger answers it */
  press: (open: () => void) => void;
  /** a long press on a table, which a native cell may still answer a moment later */
  pressTable: (open: () => void) => void;
  /** a drag began on a table's sideways scroller */
  scrollStart: () => void;
};

/**
 * Loads an engine that only runs where there is a document to draw into. It is called when a block of its kind is on screen, never at
 * start-up; a `null` answer or a throw leaves the source in a code block.
 */
export type EngineLoader<Engine> = () => Promise<Engine | null>;
/** Draws a mermaid source to an SVG string, or throws. */
export type MermaidEngine = (source: string, dark: boolean) => Promise<string>;
/** Typesets TeX to HTML or an SVG string, or returns null for a formula it cannot parse. */
export type KatexEngine = (tex: string, display: boolean) => string | null;
