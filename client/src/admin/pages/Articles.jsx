import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArticleReviewQueue } from '../../components/admin/ArticleReviewQueue.jsx';
import { PregenerateForm } from '../../components/admin/PregenerateForm.jsx';
import { Tabs, useAdminT } from '../ui.jsx';

export default function Articles({ role }) {
  const { t } = useAdminT();
  const { t: tApp } = useTranslation();
  const [tab, setTab] = useState('draft');
  const tabs = ['draft', 'reported', 'approved', 'rejected', ...(role === 'moderator' ? [] : ['pregen'])];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.articles')}</h1>
      <Tabs
        label={t('nav.articles')}
        value={tab}
        onChange={setTab}
        tabs={tabs.map((k) => [k, tApp(`admin.tabs.${k}`)])}
      />
      {tab === 'pregen' ? <PregenerateForm /> : <ArticleReviewQueue key={tab} status={tab} />}
    </div>
  );
}
