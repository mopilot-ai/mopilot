// The body of untrusted markup, parsed by a document that runs and loads nothing.

/** XHTML (a book's chapter) is read as XML, where <script/> closes itself; markup XML refuses is read as HTML. */
export function htmlBody(source: string, xhtml = false): Element {
  if (xhtml) {
    const strict = new DOMParser().parseFromString(source, 'application/xhtml+xml');
    const body = strict.getElementsByTagName('parsererror').length ? null : strict.getElementsByTagName('body')[0];
    if (body) return body;
  }
  return new DOMParser().parseFromString(source, 'text/html').body;
}
