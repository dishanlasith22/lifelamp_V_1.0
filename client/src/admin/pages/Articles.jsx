import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ArticleReviewQueue } from '../../components/admin/ArticleReviewQueue.jsx';
import { Tabs, useAdminT } from '../ui.jsx';
import { Reviewers } from './Reviewers.jsx';

const RANK = { user: 0, reviewer: 1, moderator: 2, admin: 3, super_admin: 4 };

/** Review queue. Reviewers see only their categories (server-side); admins also manage reviewers here. */
export default function Articles({ role }) {
  const { t } = useAdminT();
  const { t: tApp } = useTranslation();
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  const [tab, setTab] = useState('draft');
  const tabs = [
    ...['draft', 'reported', 'approved', 'rejected'].map((k) => [k, tApp(`admin.tabs.${k}`)]),
    ...(RANK[role] >= RANK.admin ? [['reviewers', t('articles.reviewers')]] : []),
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.articles')}</h1>
      <Tabs label={t('nav.articles')} value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'reviewers' ? (
        <Reviewers />
      ) : (
        <ArticleReviewQueue
          key={`${tab}-${jobId ?? ''}`}
          status={tab}
          jobId={jobId}
          onClearJob={() => setParams({})}
        />
      )}
    </div>
  );
}
