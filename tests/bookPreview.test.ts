// EPUB previews: chapters and titles, hostile names and markup, copy protection and the size limits.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import JSZip from 'jszip';

let bytes = async (): Promise<any> => ({ kind: 'text', text: '' });
installNativeStub({ fs: { readPreview: () => bytes() } });
mock.module('../src/session/open.ts', { namedExports: { openFile: () => {} } });
const { createElement: h, act } = await import('react');
const { openBook, entryName, ProtectedBook, BOOK_ENTRIES, CHAPTER_BYTES, PICTURE_BYTES } = await import('../src/lib/previewBook.ts');
const { htmlBody } = await import('../src/lib/htmlBody.ts');
const { FileBookPreview } = await import('../src/components/panels/FileBookPreview.tsx');

const xhtml = (body: string) =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><script/></head><body>${body}</body></html>`;
const HOSTILE =
  '<script>window.ran=1</script><img src="https://evil.test/a.png" onerror="window.ran=2"/><img src="../../../etc/p.png"/>' +
  '<img src="pic.png" alt="ok"/><img src="pic.png"/><img src="big.png"/><img src="notes.txt"/><img/>' +
  '<a href="https://evil.test">link</a><p>Body one</p>';

async function epub(extra: Record<string, string | Uint8Array> = {}, opf?: string) {
  const zip = new JSZip();
  const files: Record<string, string | Uint8Array> = {
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf':
      opf ??
      `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
      <item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
      <item id="b" href="b%20b.xhtml" media-type="application/xhtml+xml"/>
      <item id="c" href="c.xhtml" media-type="application/xhtml+xml"/>
      <item id="out" href="../../x.xhtml" media-type="application/xhtml+xml"/>
      <item id="font" href="f.otf" media-type="font/otf"/>
      <item id="bare" media-type="text/css"/>
      </manifest><spine toc="ncx"><itemref idref="a"/><itemref idref="b"/><itemref idref="c"/><itemref idref="out"/><itemref idref="font"/><itemref idref="none"/></spine></package>`,
    'OPS/nav.xhtml': xhtml('<nav><ol><li><a href="a.xhtml#top">  The   start </a></li><li><a href="https://x">no</a></li></ol></nav>'),
    'OPS/toc.ncx':
      '<ncx><navMap><navPoint><navLabel><text>Other</text></navLabel><content src="a.xhtml"/></navPoint><navPoint><navLabel><text>Second</text></navLabel><content src="b%20b.xhtml"/></navPoint><navPoint/></navMap></ncx>',
    'OPS/a.xhtml': xhtml(HOSTILE),
    'OPS/b b.xhtml': '<p>loose &nbsp; html</p>',
    'OPS/c.xhtml': xhtml('x'.repeat(CHAPTER_BYTES)),
    'OPS/pic.png': new Uint8Array([1, 2, 3]),
    'OPS/big.png': new Uint8Array(PICTURE_BYTES + 1),
    'OPS/notes.txt': 'x',
    'OPS/f.otf': 'font',
    ...extra,
  };
  for (const [name, data] of Object.entries(files)) zip.file(name, data);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('a name stays inside the archive', () => {
  assert.equal(entryName('OPS/text/a.xhtml', '../img/p%201.png?x#y'), 'OPS/img/p 1.png');
  assert.equal(entryName('OPS/a.xhtml', '/cover.png'), 'cover.png');
  assert.equal(entryName('OPS/a.xhtml', './b%.png'), 'OPS/b%.png');
  for (const href of ['../../x', 'https://a/b', '//a/b', 'data:x', '', '#top']) assert.equal(entryName('OPS/a.xhtml', href), null, href);
});

test('chapters have their titles, and only the book’s own small pictures are unpacked', async () => {
  const book = await openBook(await epub());
  assert.deepEqual(book.titles, ['The start', 'Second', 'Chapter 3']);
  const first = await book.chapter(0);
  assert.ok(first !== 'too-large');
  assert.deepEqual([...first.pictures], [['pic.png', `data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}`]]);
  assert.equal(await book.chapter(2), 'too-large');
  assert.equal(htmlBody('<p>a</p>').textContent, 'a');
});

test('a locked chapter refuses the book, locked fonts do not, and a broken book says so', async () => {
  const lock = (uri: string) => ({
    'META-INF/encryption.xml': `<encryption><EncryptedData><CipherData><CipherReference URI="${uri}"/></CipherData></EncryptedData></encryption>`,
  });
  await assert.rejects(openBook(await epub(lock('OPS/a.xhtml'))), ProtectedBook);
  assert.ok(await openBook(await epub(lock('OPS/f.otf'))));
  await assert.rejects(openBook(await epub({}, '<package><manifest/><spine/></package>')), /no chapters/);
  await assert.rejects(openBook(await epub({ 'META-INF/container.xml': '<container/>' })), /no contents/);
  const many = Object.fromEntries(Array.from({ length: BOOK_ENTRIES }, (_, i) => [`n${i}`, '']));
  await assert.rejects(openBook(await epub(many)), /Too many files/);
});

/** Unpacking takes as long as the machine takes: wait until the view shows no spinner. */
const settle = async () => {
  for (let n = 0; n < 500; n++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    if (!document.querySelector('[aria-label="Loading preview"]')) return;
  }
};
test('UTF-16 chapters read, and a book with no contents page numbers its chapters', async () => {
  const utf16 = (text: string, big: boolean) => {
    const bytes = Buffer.from(`\ufeff${text}`, 'utf16le');
    return big ? bytes.swap16() : bytes;
  };
  const opf =
    '<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>';
  const book = await openBook(
    await epub(
      {
        'OPS/a.xhtml': utf16(xhtml('little'), false),
        'OPS/b.xhtml': utf16(xhtml('big'), true),
        'META-INF/encryption.xml': '<e><CipherReference/></e>',
      },
      opf,
    ),
  );
  assert.deepEqual(book.titles, ['Chapter 1', 'Chapter 2']);
  for (const [index, words] of ['little', 'big'].entries())
    assert.match(((await book.chapter(index)) as { html: string }).html, new RegExp(words));
});

test('a chapter whose bytes are damaged says so', async () => {
  const data = await epub();
  const name = Buffer.from(data).indexOf('OPS/a.xhtml');
  // a block type DEFLATE does not have
  data[name + 'OPS/a.xhtml'.length] = 0x07;
  bytes = async () => ({ kind: 'binary', data });
  const shown = await render(view());
  await settle();
  assert.match(shown.host.textContent!, /may be damaged/);
  await shown.unmount();
});

const view = (revision?: string, retry = () => {}) => h(FileBookPreview, { path: '/repo/a.epub', revision, text: null, onRetry: retry });

test('the view shows one chapter at a time with nothing that runs or loads, and keeps it through a reload', async () => {
  const data = await epub();
  bytes = async () => ({ kind: 'binary', data });
  const shown = await render(view());
  await settle();
  const chapter = () => shown.host.querySelector('.book-chapter')!;
  assert.match(chapter().textContent!, /Body one/);
  assert.equal(chapter().querySelector('script,[href],[onerror]'), null);
  assert.deepEqual(
    [...chapter().querySelectorAll('img')].map((i) => i.getAttribute('src')!.slice(0, 15)),
    ['data:image/png;', 'data:image/png;'],
  );
  assert.equal((window as { ran?: number }).ran, undefined);
  const press = async (name: string) => {
    await act(() => [...shown.host.querySelectorAll('button')].find((b) => b.textContent === name)!.click());
    await settle();
  };
  await press('Next');
  assert.match(chapter().textContent!, /loose/);
  await shown.rerender(view('2'));
  await settle();
  assert.match(chapter().textContent!, /loose/);
  await press('Next');
  assert.match(shown.host.textContent!, /This chapter is too large to show\./);
  await press('Previous');
  await act(() => {
    const select = shown.host.querySelector('select')!;
    select.value = '0';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  await settle();
  assert.match(chapter().textContent!, /Body one/);
  await shown.unmount();
});

test('a protected, damaged or wrongly read book says why', async () => {
  for (const [answer, message] of [
    [
      async () => ({
        kind: 'binary',
        data: await epub({ 'META-INF/encryption.xml': '<e><CipherReference URI="OPS/a.xhtml"/></e>' }),
      }),
      /copy protected and can’t be shown\./,
    ],
    [async () => ({ kind: 'binary', data: new Uint8Array([1]) }), /may be damaged/],
    [async () => ({ kind: 'text', text: 'x' }), /may be damaged/],
  ] as const) {
    bytes = answer;
    const shown = await render(view());
    await settle();
    assert.match(shown.host.textContent!, message);
    await shown.unmount();
  }
});

const pages = (body: string, pictures: Record<string, Uint8Array>) =>
  epub(
    { 'OPS/only.xhtml': xhtml(body), ...pictures },
    '<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="a" href="only.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="a"/></spine></package>',
  );

/** How often the book's entries of that ending are unpacked while `work` runs. */
async function unpacked(ending: string, work: () => Promise<unknown>) {
  const probe = new JSZip().file('p', 'p').file('p')!;
  const proto = Object.getPrototypeOf(probe);
  const real = proto.internalStream;
  let count = 0;
  proto.internalStream = function (this: { name: string }, type: string) {
    if (this.name.endsWith(ending)) count++;
    return real.call(this, type);
  };
  try {
    await work();
  } finally {
    proto.internalStream = real;
  }
  return count;
}

test('a picture too large is unpacked once however it is named, and a chapter named twice is one', async () => {
  const body = Array.from({ length: 30 }, (_, n) => `<img src="z.png?${n}"/><img src="./z.png"/>`).join('');
  const book = await openBook(await pages(body, { 'OPS/z.png': new Uint8Array(PICTURE_BYTES + 1) }));
  assert.equal(book.titles.length, 1);
  assert.equal(await unpacked('.png', () => book.chapter(0)), 1);
});

test('a chapter’s unpacking is bounded, pictures that fail included, and stops when nobody waits', async () => {
  const names = Array.from({ length: 20 }, (_, n) => `z${n}.png`);
  const big = new Uint8Array(PICTURE_BYTES + 1);
  const book = await openBook(
    await pages(names.map((name) => `<img src="${name}"/>`).join(''), Object.fromEntries(names.map((name) => [`OPS/${name}`, big]))),
  );
  assert.equal(await unpacked('.png', () => book.chapter(0)), 8);
  let asked = 0;
  assert.equal(await unpacked('.png', () => book.chapter(0, () => asked++ < 3)), 3);
});
