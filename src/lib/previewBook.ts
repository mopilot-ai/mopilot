// An EPUB read from its bytes: the spine's chapters with their titles, one chapter and its pictures at a time.
import type JSZip from 'jszip';
import { previewMediaType } from '../../shared/filePreview.mjs';
import { htmlBody } from './htmlBody';
import { decodeLinkPath } from './paths';

export const BOOK_ENTRIES = 10_000;
export const CHAPTER_BYTES = 2 * 1024 * 1024;
export const PICTURE_BYTES = 5 * 1024 * 1024;
export const CHAPTER_PICTURES_BYTES = 20 * 1024 * 1024;

export class ProtectedBook extends Error {}

export type BookChapter = { html: string; pictures: Map<string, string> } | 'too-large';
export type Book = { titles: string[]; chapter(index: number, wanted?: () => boolean): Promise<BookChapter> };

/** A name inside the archive; an address with a scheme, or one that climbs past the root, is nothing. */
export function entryName(from: string, href: string): string | null {
  const path = decodeLinkPath(href.split(/[?#]/)[0], { isUrl: true, isFileUrl: true });
  if (!path || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) return null;
  const out = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

/** An entry's bytes, unpacked only as far as `max`: null when it is larger. */
function unpack(entry: JSZip.JSZipObject, max: number): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const stream = (entry as unknown as { internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array> }).internalStream(
      'uint8array',
    );
    stream
      .on('data', (chunk) => {
        size += chunk.length;
        if (size <= max) return void chunks.push(chunk);
        stream.pause();
        resolve(null);
      })
      .on('error', reject)
      .on('end', () => {
        const all = new Uint8Array(size);
        let at = 0;
        for (const chunk of chunks) {
          all.set(chunk, at);
          at += chunk.length;
        }
        resolve(all);
      })
      .resume();
  });
}

const decode = (bytes: Uint8Array) =>
  new TextDecoder(
    bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8',
  ).decode(bytes);

async function text(zip: JSZip, name: string | null): Promise<string | null> {
  const entry = name === null ? null : zip.file(name);
  if (!entry) return null;
  const bytes = await unpack(entry, CHAPTER_BYTES);
  return bytes && decode(bytes);
}

const elements = (source: string, name: string) =>
  Array.from(new DOMParser().parseFromString(source, 'application/xml').getElementsByTagName('*')).filter((e) => e.localName === name);

function base64(bytes: Uint8Array) {
  let out = '';
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
}

/** The titles the book's own contents page gives, by entry name. */
async function contents(zip: JSZip, nav: string | null, ncx: string | null) {
  const titles = new Map<string, string>();
  const add = (from: string, href: string | null, title: string | null | undefined) => {
    const name = href === null ? null : entryName(from, href);
    const words = title?.replace(/\s+/g, ' ').trim();
    if (name && words && !titles.has(name)) titles.set(name, words);
  };
  const page = await text(zip, nav);
  if (page) for (const link of htmlBody(page, true).querySelectorAll('nav a[href]')) add(nav!, link.getAttribute('href'), link.textContent);
  const list = await text(zip, ncx);
  if (list)
    for (const point of elements(list, 'navPoint')) {
      const own = (name: string) => Array.from(point.children).find((c) => c.localName === name);
      add(ncx!, own('content')?.getAttribute('src') ?? null, own('navLabel')?.textContent);
    }
  return titles;
}

/**
 * A chapter's pictures. An entry is unpacked once however often and however it is named, and everything unpacked counts,
 * pictures too large to keep included; `wanted` stops the work for a chapter nobody waits for.
 */
async function pictures(zip: JSZip, chapter: string, html: string, wanted: () => boolean) {
  const found = new Map<string, string>();
  const tried = new Map<string, string | null>();
  let room = CHAPTER_PICTURES_BYTES;
  let work = 2 * CHAPTER_PICTURES_BYTES;
  for (const image of htmlBody(html, true).querySelectorAll('img, image')) {
    if (!wanted()) break;
    const src = image.getAttribute('src') ?? image.getAttribute('href') ?? image.getAttribute('xlink:href');
    if (src === null || found.has(src)) continue;
    const name = entryName(chapter, src);
    const type = name === null ? null : previewMediaType(name);
    const entry = name === null || !type?.startsWith('image/') ? null : zip.file(name);
    if (!entry) continue;
    let url = tried.get(entry.name);
    if (url === undefined) {
      const max = Math.min(PICTURE_BYTES, room, work);
      const bytes = max > 0 ? await unpack(entry, max) : null;
      work -= bytes ? bytes.length : max;
      room -= bytes ? bytes.length : 0;
      url = bytes && `data:${type};base64,${base64(bytes)}`;
      tried.set(entry.name, url);
    }
    if (url) found.set(src, url);
  }
  return found;
}

export async function openBook(data: Uint8Array): Promise<Book> {
  const { default: Zip } = await import('jszip');
  const zip = await Zip.loadAsync(data);
  if (Object.keys(zip.files).length > BOOK_ENTRIES) throw new Error('Too many files in this book.');
  const container = await text(zip, 'META-INF/container.xml');
  const root = container && elements(container, 'rootfile')[0]?.getAttribute('full-path');
  const source = await text(zip, root || null);
  if (!source) throw new Error('This book has no contents.');
  const items = new Map(
    elements(source, 'item').map((item) => [
      item.getAttribute('id'),
      {
        name: entryName(root!, item.getAttribute('href') ?? ''),
        type: item.getAttribute('media-type'),
        properties: item.getAttribute('properties')?.split(/\s+/),
      },
    ]),
  );
  // each chapter once, so a list of thousands of references to one is one chapter
  const chapters = new Set<string>();
  for (const ref of elements(source, 'itemref')) {
    const item = items.get(ref.getAttribute('idref'));
    if (item?.name && /html/.test(String(item.type)) && zip.file(item.name)) chapters.add(item.name);
  }
  const spine = [...chapters];
  if (!spine.length) throw new Error('This book has no chapters.');
  // fonts are often scrambled and don't matter; a scrambled chapter can't be read
  const locked = await text(zip, 'META-INF/encryption.xml');
  if (locked && elements(locked, 'CipherReference').some((c) => chapters.has(entryName('', c.getAttribute('URI') ?? '')!)))
    throw new ProtectedBook();
  const toc = items.get(elements(source, 'spine')[0].getAttribute('toc'));
  const nav = [...items.values()].find((item) => item.properties?.includes('nav'));
  const named = await contents(zip, nav?.name ?? null, toc?.name ?? null);
  return {
    titles: spine.map((name, index) => named.get(name) ?? `Chapter ${index + 1}`),
    async chapter(index, wanted = () => true) {
      const html = await text(zip, spine[index]);
      if (html === null) return 'too-large';
      return { html, pictures: await pictures(zip, spine[index], html, wanted) };
    },
  };
}
