import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { LANGUAGES } from '../../lib/languages.js';
import { adminApi } from '../api.js';
import { Panel, inputCls, useAdminT } from '../ui.jsx';

// Sequential single hue (brand teal), light → dark with coverage share. The share is also printed in
// every cell, so the colour is never the only cue.
const STEPS = ['var(--color-subtle)', '#ccfbf1', '#99f6e4', '#2dd4bf', '#0d9488', '#115e59'];
const stepFor = (share) => (share <= 0 ? 0 : Math.min(5, 1 + Math.floor(share * 4.999)));

export default function Coverage() {
  const { t } = useAdminT();
  const [language, setLanguage] = useState('en');
  const q = useQuery({ queryKey: ['adminCoverage', language], queryFn: () => adminApi.coverage(language) });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.coverage')}</h1>
      <Panel
        description={t('coverage.intro')}
        actions={
          <label className="text-xs text-muted">
            {t('coverage.language')}
            <select
              className={`${inputCls} mt-0.5 w-44`}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.english} ({l.code})
                </option>
              ))}
            </select>
          </label>
        }
      >
        {q.isPending ? (
          <CardSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <th scope="col" className="px-2 py-1 text-start font-medium">
                    {t('coverage.category')}
                  </th>
                  <th scope="col" className="px-2 py-1 text-end font-medium">
                    {t('coverage.topics')}
                  </th>
                  {q.data.bands.map((b) => (
                    <th key={b.id} scope="col" className="px-1 py-1 text-center font-medium">
                      {b.key}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {q.data.categories.map((c) => (
                  <tr key={c.id}>
                    <th scope="row" className="whitespace-nowrap px-2 py-0.5 text-start font-medium">
                      {c.labels?.en ?? c.key}
                    </th>
                    <td className="px-2 text-end tabular-nums text-muted">{c.total}</td>
                    {c.cells.map((cell) => {
                      const share = c.total ? cell.covered / c.total : 0;
                      const s = stepFor(share);
                      return (
                        <td key={cell.band_id} className="p-0.5">
                          <div
                            className={`flex h-8 min-w-12 items-center justify-center rounded text-xs tabular-nums ${s >= 4 ? 'text-white' : 'text-ink'}`}
                            style={{ background: STEPS[s] }}
                            title={t('coverage.cell', { covered: cell.covered, total: c.total })}
                          >
                            {cell.covered}/{c.total}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
