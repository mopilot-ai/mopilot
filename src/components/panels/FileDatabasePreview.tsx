// A SQLite file in the pane: one table at a time, 100 rows a page; the table and page stay through a reload.
import { useRef, useState } from 'react';
import { native } from '../../lib/native';
import type { DatabasePage } from '../../lib/native/fs';
import { useEffectOn } from '../../lib/effects';
import type { PreviewSheet } from '../../lib/previewTables';
import { PreviewFailure } from './PreviewFailure';
import { PreviewLoading } from './PreviewStatus';
import { PreviewTable } from './PreviewTable';
import type { PreviewViewProps } from './previewViews';

const PAGE = 100;
const count = (n: number) => n.toLocaleString('en-US');

export function FileDatabasePreview({ path, revision }: PreviewViewProps) {
  // where the reader is: what was asked for, then what was shown, so a re-read asks for that and not for "the first table"
  const place = useRef<{ table: string | null; offset: number }>({ table: null, offset: 0 });
  const [asked, setAsked] = useState(0);
  const [shown, setShown] = useState<DatabasePage | 'failed' | null>(null);
  const [busy, setBusy] = useState(true);
  // only the newest request paints
  useEffectOn([path, revision, asked], () => {
    let newest = true;
    setBusy(true);
    const paint = (page: DatabasePage | 'failed') => {
      if (!newest) return;
      if (page !== 'failed' && page.table && !page.error) place.current = { table: page.table, offset: page.offset };
      setShown(page);
      setBusy(false);
    };
    native.fs.readDatabase(path, { ...place.current }).then(paint, () => paint('failed'));
    return () => {
      newest = false;
    };
  });
  const retry = () => setAsked((n) => n + 1);
  const go = (table: string, offset: number) => {
    place.current = { table, offset };
    retry();
  };
  if (shown === null) return <PreviewLoading />;
  if (shown === 'failed') return <PreviewFailure path={path} message="Could not read this database." onRetry={retry} />;
  const { tables, table, columns, rows, offset, total, more, error } = shown;
  if (!table)
    return error ? (
      <PreviewFailure path={path} message={error.message} onRetry={error.retry ? retry : undefined} />
    ) : (
      <div className="empty-state">No tables in this database.</div>
    );
  const sheet: PreviewSheet = { name: table, columns, rows, first: offset + 1, truncated: false, empty: 'This table is empty.' };
  const range = rows.length ? `Rows ${count(offset + 1)}–${count(offset + rows.length)}` : '';
  return (
    <div className="file-database-preview">
      <div className="preview-toolbar">
        <label>
          Table{' '}
          <select aria-label="Table" value={table} disabled={busy} onChange={(e) => go(e.target.value, 0)}>
            {tables.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <span role="status">{range && total !== null ? `${range} of ${count(total)}` : range}</span>
        <button type="button" className="btn" disabled={busy || offset === 0} onClick={() => go(table, Math.max(0, offset - PAGE))}>
          Previous
        </button>
        <button type="button" className="btn" disabled={busy || !more} onClick={() => go(table, offset + PAGE)}>
          Next
        </button>
      </div>
      {error ? (
        <PreviewFailure path={path} message={error.message} onRetry={error.retry ? retry : undefined} />
      ) : (
        <PreviewTable sheets={[sheet]} />
      )}
    </div>
  );
}
