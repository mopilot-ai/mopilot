// Markdown a code host or an issue tracker wrote (a description, a comment): anyone's text, so it draws no chat directives, follow-up buttons or local files, drops raw HTML, and opens only web links, in the system browser.
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { openLink } from '../../../session/open';

const web = (url: string) => (/^https?:\/\//i.test(url) ? url : '');

const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <a
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault();
          openLink(href);
        }}
      >
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  img: ({ src, alt }) => (src ? <img className="md-image" src={String(src)} alt={alt} referrerPolicy="no-referrer" /> : <>{alt}</>),
};

export function HostMarkdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={web} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}
