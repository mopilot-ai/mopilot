// The site list of "Import from your browser" after "Choose which sites": what each site would bring, searchable, with the unchecked ones left out of cookies and passwords.

import { useState } from 'react';
import type { ImportSite } from '../../lib/native';
import { pluralize } from '../../lib/format';

/** "12 cookies, 1 login". */
const brings = (s: ImportSite) =>
  [s.count ? pluralize(s.count, 'cookie') : '', s.logins ? pluralize(s.logins, 'login') : ''].filter(Boolean).join(', ');

export function BrowserImportSites({
  sites,
  checked,
  onChange,
}: {
  sites: ImportSite[];
  checked: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shown = sites.filter((s) => s.site.toLowerCase().includes(wanted));
  const set = (names: string[], on: boolean) => {
    const next = new Set(checked);
    for (const name of names) {
      if (on) next.add(name);
      else next.delete(name);
    }
    onChange(next);
  };
  const all = (on: boolean) =>
    set(
      shown.map((s) => s.site),
      on,
    );
  return (
    <div className="import-sites">
      <input type="search" aria-label="Search sites" placeholder="Search sites" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="import-sites-all">
        <button type="button" className="btn sm" onClick={() => all(true)}>
          Select all
        </button>
        <button type="button" className="btn sm" onClick={() => all(false)}>
          Select none
        </button>
      </div>
      <ul className="import-site-list" aria-label="Sites">
        {shown.map((s) => (
          <li key={s.site}>
            <label>
              <input type="checkbox" checked={checked.has(s.site)} onChange={(e) => set([s.site], e.target.checked)} />
              <span className="import-name">{s.site}</span>
              <span className="import-muted">{brings(s)}</span>
              {s.sensitive && s.reason && <span className="import-muted import-site-reason">{s.reason}</span>}
            </label>
          </li>
        ))}
        {!shown.length && <li className="import-muted">No sites match</li>}
      </ul>
    </div>
  );
}
