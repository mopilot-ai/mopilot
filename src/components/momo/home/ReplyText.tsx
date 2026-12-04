// A MoMo chat reply's Markdown, formatting only: paragraphs, headings, lists, quotes, tables, emphasis and code. A notice can quote mail, so links read as their words, an image as its description, and raw HTML and directives never draw or load.
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** What a reply may draw: text structure and emphasis, nothing that loads, opens or acts (an image is drawn as its words below). */
const ALLOWED = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'img',
];
const PLUGINS = [remarkGfm];
/** An image reads as its description, as the phone draws it: nothing is fetched. */
const COMPONENTS: Components = { img: ({ alt }) => <>{alt}</> };

export const ReplyText = memo(function ReplyText({ text }: { text: string }) {
  return (
    <div className="md">
      {/* a link keeps its words (unwrapped); raw HTML stays out */}
      <ReactMarkdown allowedElements={ALLOWED} unwrapDisallowed skipHtml remarkPlugins={PLUGINS} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
