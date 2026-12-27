// A machine file's text in the pane: the lines a link named and the ones the draft quotes marked, and "Add to chat" on a selection.
import { useRef } from 'react';
import { locateFileQuote } from '../../../../shared/fileQuotes.mjs';
import { useEffectOn } from '../../../lib/effects';
import { QuoteSelection, useCanQuote, useQuotedRanges, type SelectedLines } from './QuoteSelection';

type Segment = { line: number; text: string; hit: boolean; quoted: boolean };

/** The text cut where a mark starts or ends; the newline between two segments is the marked block's own. */
function segments(lines: string[], marked: (n: number) => { hit: boolean; quoted: boolean }) {
  const out: Segment[] = [];
  lines.forEach((text, i) => {
    const { hit, quoted } = marked(i + 1);
    const last = out.at(-1);
    if (last && last.hit === hit && last.quoted === quoted) last.text += `\n${text}`;
    else out.push({ line: i + 1, text, hit, quoted });
  });
  return out;
}

/** The selection in the marked-up text as offsets and lines of the file itself. */
export function selectedInText(root: HTMLElement, text: string): SelectedLines | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const offset = (node: Node, at: number) => {
    const before = document.createRange();
    before.selectNodeContents(root);
    before.setEnd(node, at);
    // the newlines between segments are not in the DOM
    const passed = [...root.children].slice(1).filter((segment) => before.comparePoint(segment, 0) <= 0).length;
    return before.toString().length + passed;
  };
  const from = offset(range.startContainer, range.startOffset);
  const to = offset(range.endContainer, range.endOffset);
  const chosen = text.slice(from, to);
  if (!chosen.trim()) return null;
  const lineAt = (at: number) => text.slice(0, at).split('\n').length;
  const startLine = lineAt(from);
  const endLine = Math.max(startLine, lineAt(chosen.endsWith('\n') ? to - 1 : to));
  return { text: chosen, startLine, endLine, rect: range.getBoundingClientRect() };
}

export function RemoteText({
  machineId,
  path,
  chatId,
  text,
  line,
  endLine,
}: {
  machineId: string;
  path: string;
  chatId?: string | null;
  text: string;
  line?: number;
  endLine?: number;
}) {
  const mark = useRef<HTMLElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const canQuote = useCanQuote(chatId, machineId);
  const quoted = useQuotedRanges(chatId, path);
  const lines = text.split('\n');
  const from = line && line >= 1 && line <= lines.length ? line : 0;
  const to = from ? Math.min(Math.max(endLine ?? from, from), lines.length) : 0;
  useEffectOn([from, text], () => {
    mark.current?.scrollIntoView({ block: 'center' });
  });
  const marked = quoted.flatMap((q) => locateFileQuote(text, q) ?? []);
  const parts = segments(lines, (n) => ({
    hit: n >= from && n <= to,
    quoted: marked.some((q) => n >= q.first && n <= q.last),
  }));
  return (
    <>
      <pre ref={pre} className="remote-file-text">
        {parts.map((part) =>
          part.hit || part.quoted ? (
            <mark
              key={part.line}
              ref={part.line === from ? mark : undefined}
              className={[part.hit && 'remote-file-hit', part.quoted && 'file-preview-quoted'].filter(Boolean).join(' ')}
            >
              {part.text}
            </mark>
          ) : (
            <span key={part.line}>{part.text}</span>
          ),
        )}
      </pre>
      {canQuote && <QuoteSelection hostRef={pre} chatId={chatId!} path={path} read={() => selectedInText(pre.current!, text)} />}
    </>
  );
}
