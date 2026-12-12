import { useTranslation } from 'react-i18next';
import { Hammer } from 'lucide-react';
import { EmptyState } from '../components/ui/States.jsx';

/** Placeholder for sections built in later milestones (chat M2, wallet M4, plan M5, find M6...). */
export default function ComingSoon({ titleKey }) {
  const { t } = useTranslation();
  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">{t(titleKey)}</h1>
      <EmptyState icon={Hammer} title={t('common.comingSoon')} body={t('common.comingSoonBody')} />
    </div>
  );
}
