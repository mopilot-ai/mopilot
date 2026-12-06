// How the vendored parser reads links so a reply reads as it does on the classic screen and the Mac: only written, scheme, www and mail addresses link, a bare address ends where a CJK sentence takes over, and a URL stays as it was written.
import type MarkdownIt from 'markdown-it';
import { sentenceStart } from '../../../../shared/markdownParse.mjs';

type Linkify = MarkdownIt['linkify'];
type Found = NonNullable<ReturnType<Linkify['match']>>[number];

const ADDRESS = /^(?:https?:\/\/|www\.)/i;
/** What follows `www.`: up to the next space, without the punctuation that ends a sentence. */
const AFTER_WWW = /^[^\s<]*[^\s<?!.,:;*_~'"()[\]]/;

/** Ends `link` where the sentence takes over; the words it gives up stay text. */
function trim(link: Found): void {
  const at = ADDRESS.test(link.raw) ? sentenceStart(link.raw) : -1;
  if (at <= 0) return;
  const drop = link.raw.length - at;
  link.raw = link.raw.slice(0, at);
  link.text = link.text.slice(0, -drop);
  link.url = link.url.slice(0, -drop);
  link.lastIndex -= drop;
}

export function applyReplyLinkRules(markdown: MarkdownIt): void {
  // `^[...]` is text, as on the classic screen: an inline footnote has no label to show
  markdown.disable('footnote_inline', true);
  // the address a person copies or reads in the link menu is the one that was written, not its punycode and percent form
  markdown.normalizeLink = (url) => url;
  markdown.normalizeLinkText = (url) => url;
  const { linkify } = markdown;
  // a protocol-relative `//host` is a path someone wrote, not an address
  linkify.add('//', null);
  // a file name (README.md, deploy.sh) is not a web address
  linkify.set({ fuzzyLink: false }).add('www.', {
    validate: (text, pos) => AFTER_WWW.exec(text.slice(pos))?.[0].length ?? 0,
    normalize: (link) => {
      link.url = `http://${link.url}`;
    },
  });
  const match = linkify.match.bind(linkify);
  const matchAtStart = linkify.matchAtStart.bind(linkify);
  linkify.match = (text) => {
    const links = match(text);
    links?.forEach(trim);
    return links;
  };
  linkify.matchAtStart = (text) => {
    const link = matchAtStart(text);
    if (link) trim(link);
    return link;
  };
}
