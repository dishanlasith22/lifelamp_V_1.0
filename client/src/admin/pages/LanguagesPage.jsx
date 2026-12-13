import { useState } from 'react';
import { ResourceTable } from '../ResourceTable.jsx';
import { Tabs, useAdminT } from '../ui.jsx';

export default function LanguagesPage() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('languages');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.languages')}</h1>
      <Tabs
        label={t('nav.languages')}
        value={tab}
        onChange={setTab}
        tabs={['languages', 'countries', 'regions'].map((k) => [k, t(`languages.${k}`)])}
      />
      <ResourceTable key={tab} name={tab} title={t(`languages.${tab}`)} />
    </div>
  );
}
