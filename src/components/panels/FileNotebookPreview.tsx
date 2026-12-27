// A notebook shown as its cells: Markdown, code and the outputs saved in the file. Nothing runs and no outside address loads.
import { Component, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { normalizeMath, rehypePlugins, remarkPlugins } from '../../lib/markdownMath';
import {
  NOTEBOOK_OUTPUT_CHARS,
  parseNotebook,
  tooComplex,
  type Notebook,
  type NotebookCell,
  type NotebookOutput,
} from '../../lib/previewNotebook';
import { isLargeNotebook } from './files/previewLimits';
import { assetUrl, decodeLinkPath, dirname, joinPath } from '../../lib/paths';
import { previewMediaType } from '../../../shared/filePreview.mjs';
import { withKeys } from '../../lib/listKeys';
import { isEnter } from '../../lib/focus';
import { openUrl } from '../../session/open';
import { CodeBlock } from '../markdown/Markdown';
import { PreviewFailure } from './PreviewFailure';
import { SafeHtml } from './SafeHtml';

export const NOTEBOOK_CELLS = 100;

/**
 * A picture a cell names: inside the file (data:, attachment:) or a picture file relative to the notebook's folder
 * (`folder` null: a notebook from another machine, which has none). Anything with a scheme or a host is not loaded.
 */
export function notebookPicture(src: string, folder: string | null, attachments: Map<string, string>): string | null {
  if (/^data:image\//i.test(src)) return src;
  const path = decodeLinkPath(src, { isUrl: true, isFileUrl: true });
  if (path.startsWith('attachment:')) return attachments.get(path.slice('attachment:'.length)) ?? null;
  if (folder === null || /^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(path)) return null;
  return previewMediaType(path)?.startsWith('image/') ? assetUrl(joinPath(folder, path)) : null;
}

function Picture({ src, alt }: { src: string | null; alt: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) return <span className="preview-missing-picture">Picture not loaded</span>;
  return <img src={src} alt={alt} onError={() => setBroken(src)} />;
}

/** A Markdown cell. Not the chat's Markdown, which fetches remote pictures and site icons. */
function CellMarkdown({ text, folder, attachments }: { text: string; folder: string | null; attachments: Map<string, string> }) {
  const components = useMemo<Components>(
    () => ({
      img: ({ src, alt }) => <Picture src={notebookPicture(String(src), folder, attachments)} alt={String(alt)} />,
      // no href: nothing can navigate the window, and only a press opens a web address
      a: ({ href, children }) =>
        /^https?:\/\//i.test(String(href)) ? (
          <a
            role="link"
            tabIndex={0}
            title={href}
            onClick={() => openUrl(href!)}
            onKeyDown={(e) => {
              if (isEnter(e)) openUrl(href!);
            }}
          >
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
      table: ({ children }) => (
        <div className="md-table-wrap">
          <table>{children}</table>
        </div>
      ),
      pre: ({ children }) => <>{children}</>,
      code: ({ className, children }) => {
        const lang = /language-(\S+)/.exec(String(className))?.[1];
        const code = String(children);
        return lang || code.includes('\n') ? <CodeBlock code={code.replace(/\n$/, '')} lang={lang ?? 'text'} /> : <code>{children}</code>;
      },
    }),
    [folder, attachments],
  );
  if (tooComplex(text))
    return (
      <>
        <p className="preview-notice">Too complex to format. Shown as plain text.</p>
        <pre className="nb-text">{text}</pre>
      </>
    );
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        skipHtml
        urlTransform={(url) => url}
        components={components}
      >
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
}

const noAttachments = new Map<string, string>();
const latexSource = (text: string) => `$$\n${text.trim().replace(/^(\$\$?|\\\[)|(\$\$?|\\\])$/g, '')}\n$$`;
/** Pictures inside an HTML output come from the output itself, never from an address. */
const inlinePicture = (src: string) => (/^data:image\//i.test(src) ? src : null);

function Output({ output, folder }: { output: NotebookOutput; folder: string | null }) {
  switch (output.kind) {
    case 'picture':
      return <Picture src={output.src} alt="Output picture" />;
    case 'html':
      return (
        <SafeHtml
          html={output.text}
          resolveImage={inlinePicture}
          maxChars={NOTEBOOK_OUTPUT_CHARS}
          otherwise={output.fallback && <Output output={output.fallback} folder={folder} />}
        />
      );
    case 'markdown':
      return <CellMarkdown text={output.text} folder={folder} attachments={noAttachments} />;
    case 'latex':
      return <CellMarkdown text={latexSource(output.text)} folder={folder} attachments={noAttachments} />;
    case 'notice':
      return <p className="preview-notice">{output.text}</p>;
    default:
      return <pre className={`nb-text ${output.tone ?? ''}`}>{output.text}</pre>;
  }
}

/** A cell that can't be drawn shows its text; the others, and the app around them, stay. */
class CellGuard extends Component<{ cell: NotebookCell; children: ReactNode }, { failed: NotebookCell | null; broken: boolean }> {
  state = { failed: null as NotebookCell | null, broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  static getDerivedStateFromProps(props: { cell: NotebookCell }, state: { failed: NotebookCell | null; broken: boolean }) {
    // the file was read again: try the new cell
    if (state.failed && state.failed !== props.cell) return { failed: null, broken: false };
    return state.broken && !state.failed ? { failed: props.cell } : null;
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="nb-body">
        <p className="preview-notice">This cell can’t be shown. Showing its text.</p>
        <pre className="nb-text">{this.props.cell.source}</pre>
      </div>
    );
  }
}

function Cell({ cell, language, folder }: { cell: NotebookCell; language: string; folder: string | null }) {
  let body: ReactNode;
  if (cell.type === 'markdown') body = <CellMarkdown text={cell.source} folder={folder} attachments={cell.attachments} />;
  else if (cell.type === 'raw') body = <pre className="nb-text">{cell.source}</pre>;
  else
    body = (
      <>
        <CodeBlock code={cell.source} lang={language} />
        {withKeys(cell.outputs, (o) => o.kind).map(({ key, item }) => (
          <div key={key} className="nb-output">
            <Output output={item} folder={folder} />
          </div>
        ))}
        {cell.more > 0 && <p className="preview-notice">{cell.more.toLocaleString('en-US')} more outputs are not shown.</p>}
      </>
    );
  return (
    <div className={`nb-cell ${cell.type}`}>
      <span className="nb-count">{cell.type === 'code' ? `[${cell.count ?? ' '}]` : ''}</span>
      <CellGuard cell={cell}>
        <div className="nb-body">{body}</div>
      </CellGuard>
    </div>
  );
}

/** null for text that is not (yet) a whole notebook. */
function read(text: string): Notebook | 'older' | null {
  try {
    return parseNotebook(text);
  } catch {
    return null;
  }
}

export function FileNotebookPreview({
  path,
  text,
  onRetry,
  remote = false,
}: {
  path: string;
  text: string | null;
  onRetry: () => void;
  /** a notebook on another machine: it has no folder here, and no program here opens it */
  remote?: boolean;
}) {
  const parsed = useMemo(() => read(String(text)), [text]);
  // a file caught half-written keeps showing what was read last
  const [kept, setKept] = useState(parsed);
  if (parsed !== null && parsed !== kept) setKept(parsed);
  const notebook = parsed ?? kept;
  const [shown, setShown] = useState(NOTEBOOK_CELLS);
  const local = remote ? undefined : path;
  // View source is off for a large local notebook, so its screens don't send anyone there
  const advice = remote || !isLargeNotebook('notebook', String(text)) ? ' Use View source.' : '';
  if (notebook === 'older') return <PreviewFailure path={local} message={`This notebook uses an older format.${advice}`} />;
  if (!notebook) return <PreviewFailure path={local} message={`Could not read this notebook.${advice}`} onRetry={onRetry} />;
  const folder = remote ? null : dirname(path);
  return (
    <div className="nb-preview">
      {parsed === null && (
        <p className="preview-notice" role="status">
          This notebook can’t be read right now. Showing the last readable version.
        </p>
      )}
      {withKeys(notebook.cells.slice(0, shown), (c) => c.type).map(({ key, item }) => (
        <Cell key={key} cell={item} language={notebook.language} folder={folder} />
      ))}
      {notebook.cells.length === 0 && <div className="empty-state">This notebook has no cells.</div>}
      {notebook.cells.length > shown && (
        <button type="button" className="btn nb-more" onClick={() => setShown((n) => n + NOTEBOOK_CELLS)}>
          Show more cells
        </button>
      )}
    </div>
  );
}
