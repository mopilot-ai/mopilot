// CSV/TSV and Excel share an accessible scrollable table, worksheet picker and explicit display limits.
import { useState } from 'react';
import { type PreviewSheet, PREVIEW_ROWS, PREVIEW_COLUMNS } from '../../lib/previewTables';
import { withKeys } from '../../lib/listKeys';

export function PreviewTable({ sheets }: { sheets: PreviewSheet[] }) {
  const [selected, setSelected] = useState(0);
  const sheet = sheets[selected];
  if (!sheet) return <div className="empty-state">This workbook has no worksheets.</div>;
  return (
    <div className="file-table-preview">
      {sheets.length > 1 && (
        <label className="preview-toolbar">
          Worksheet{' '}
          <select aria-label="Worksheet" value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
            {sheets.map((s, index) => (
              <option key={s.name} value={index}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {sheet.truncated && (
        <div role="status" className="preview-notice">
          Showing up to {PREVIEW_ROWS.toLocaleString()} rows and {PREVIEW_COLUMNS} columns.
        </div>
      )}
      {sheet.rows.length || sheet.columns ? (
        <div className="preview-table-scroll">
          <table aria-label={sheet.name}>
            {sheet.columns && (
              <thead>
                <tr>
                  <td />
                  {withKeys(sheet.columns, (name) => name).map(({ key, item }) => (
                    <th key={key} scope="col">
                      {item}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {withKeys(sheet.rows, (row) => JSON.stringify(row)).map(({ key, item: row, index }) => (
                <tr key={key}>
                  <th scope="row">{(sheet.first ?? 1) + index}</th>
                  {withKeys(row, (text) => String(text)).map(({ key, item }) =>
                    item === null ? (
                      <td key={key} className="preview-null">
                        NULL
                      </td>
                    ) : (
                      <td key={key}>{item}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">{sheet.empty ?? 'This sheet is empty.'}</div>
      )}
      {sheet.columns && !sheet.rows.length && <div className="empty-state">{sheet.empty}</div>}
    </div>
  );
}
