import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { EmptyState } from '../components/ui/States.jsx';
import { ArticleReviewQueue } from '../components/admin/ArticleReviewQueue.jsx';
import { PregenerateForm } from '../components/admin/PregenerateForm.jsx';
import { IntentReviewQueue } from '../components/admin/IntentReviewQueue.jsx';

const STAFF = ['moderator', 'admin', 'super_admin'];
const TABS = ['draft', 'reported', 'approved', 'rejected', 'intents', 'pregen'];

/**
 * Admin console (minimal M3 version: article review + pre-generation). The full panel is M7.
 * Hiding this page is only UX: every admin API route is protected on the server.
 */
export default function Admin() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const role = session?.user?.role;
  const [tab, setTab] = useState('draft');
  if (!STAFF.includes(role)) return <EmptyState icon={ShieldAlert} title={t('admin.noAccess')} />;
  const tabs = role === 'moderator' ? TABS.filter((x) => x !== 'pregen') : TABS;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('admin.title')}</h1>
      <div role="tablist" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {tabs.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold ${tab === k ? 'bg-brand-700 text-white' : 'bg-subtle hover:bg-line'}`}
          >
            {t(`admin.tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === 'pregen' ? (
        <PregenerateForm />
      ) : tab === 'intents' ? (
        <IntentReviewQueue />
      ) : (
        <ArticleReviewQueue key={tab} status={tab} />
      )}
    </div>
  );
}
