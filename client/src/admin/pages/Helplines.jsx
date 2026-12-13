import { useQuery } from '@tanstack/react-query';
import { adminApi } from '../api.js';
import { ResourceTable } from '../ResourceTable.jsx';
import { Panel, useAdminT } from '../ui.jsx';

export default function Helplines() {
  const { t } = useAdminT();
  // Countries with no helpline row (the XX global fallback does not count).
  const missing = useQuery({
    queryKey: ['adminHelplineGaps'],
    queryFn: async () => {
      const [countries, lines] = await Promise.all([
        adminApi.rows('countries', { f_active: 'true', page: 1, pageSize: 1000 }),
        adminApi.rows('helplines', { page: 1, pageSize: 1000 }),
      ]);
      const have = new Set(lines.rows.map((r) => r.country));
      return countries.rows.filter((c) => !have.has(c.code));
    },
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.helplines')}</h1>
      <ResourceTable name="helplines" title={t('nav.helplines')} />
      {missing.data && (
        <Panel
          title={t('helplines.missing', { n: missing.data.length })}
          description={t('helplines.missingNote')}
        >
          <ul className="flex flex-wrap gap-1">
            {missing.data.map((c) => (
              <li
                key={c.code}
                className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
                title={c.names?.en}
              >
                {c.code} {c.names?.en}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
