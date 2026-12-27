// An EPUB in the pane: one chapter at a time as safe HTML, picked from a list; the chapter stays through a reload.
import { useCallback, useState } from 'react';
import { native } from '../../lib/native';
import { openBook, ProtectedBook, type Book, type BookChapter } from '../../lib/previewBook';
import { useEffectOn } from '../../lib/effects';
import { PreviewFailure } from './PreviewFailure';
import { PreviewLoading } from './PreviewStatus';
import { SafeHtml } from './SafeHtml';
import type { PreviewViewProps } from './previewViews';

const DAMAGED = 'Could not read this book. It may be damaged.';

async function read(path: string) {
  const input = await native.fs.readPreview(path);
  if (input.kind !== 'binary') throw new Error('Not a book.');
  return openBook(input.data);
}

export function FileBookPreview({ path, revision, onRetry }: PreviewViewProps) {
  const [book, setBook] = useState<Book | { failed: string } | null>(null);
  useEffectOn([path, revision], () => {
    let newest = true;
    read(path).then(
      (opened) => newest && setBook(opened),
      (error) =>
        newest && setBook({ failed: error instanceof ProtectedBook ? 'This book is copy protected and can’t be shown.' : DAMAGED }),
    );
    return () => {
      newest = false;
    };
  });
  if (!book) return <PreviewLoading />;
  if ('failed' in book) return <PreviewFailure path={path} message={book.failed} onRetry={onRetry} />;
  return <Chapters path={path} book={book} onRetry={onRetry} />;
}

function Chapters({ path, book, onRetry }: { path: string; book: Book; onRetry: () => void }) {
  const [wanted, setWanted] = useState(0);
  const index = Math.min(wanted, book.titles.length - 1);
  const [shown, setShown] = useState<{ index: number; content: BookChapter | 'failed' } | null>(null);
  useEffectOn([book, index], () => {
    let newest = true;
    const paint = (content: BookChapter | 'failed') => newest && setShown({ index, content });
    book.chapter(index, () => newest).then(paint, () => paint('failed'));
    return () => {
      newest = false;
    };
  });
  const content = shown?.index === index ? shown.content : null;
  const pictures = typeof content === 'object' ? content?.pictures : undefined;
  const resolve = useCallback((src: string) => pictures?.get(src) ?? null, [pictures]);
  return (
    <div className="file-book-preview">
      <div className="preview-toolbar">
        <label>
          Chapter{' '}
          <select aria-label="Chapter" value={index} onChange={(e) => setWanted(Number(e.target.value))}>
            {book.titles.map((title, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: chapters are their place in the spine, and titles can repeat
              <option key={n} value={n}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" disabled={index === 0} onClick={() => setWanted(index - 1)}>
          Previous
        </button>
        <button type="button" className="btn" disabled={index === book.titles.length - 1} onClick={() => setWanted(index + 1)}>
          Next
        </button>
      </div>
      {content === null ? (
        <PreviewLoading />
      ) : content === 'failed' ? (
        <PreviewFailure path={path} message={DAMAGED} onRetry={onRetry} />
      ) : content === 'too-large' ? (
        <PreviewFailure path={path} message="This chapter is too large to show." />
      ) : (
        <div key={index} className="book-chapter">
          <SafeHtml html={content.html} resolveImage={resolve} xhtml />
        </div>
      )}
    </div>
  );
}
