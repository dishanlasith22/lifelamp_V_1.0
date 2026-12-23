import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { GrowthKeysManager } from '../components/GrowthKeysManager.jsx';
import { AccountData } from '../components/AccountData.jsx';

export default function Privacy() {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ShieldCheck className="size-6 text-brand-700 dark:text-brand-200" aria-hidden /> {t('privacy.title')}
        </h1>
        <p className="mt-1 text-muted">{t('privacy.intro')}</p>
      </div>
      <GrowthKeysManager />
      <p className="text-sm text-muted">{t('privacy.chatRetention')}</p>
      <AccountData />
    </div>
  );
}
