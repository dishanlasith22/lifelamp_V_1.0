import { AlertCircle, Inbox } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button.jsx';

export function ErrorState({ error, onRetry, className = '' }) {
  const { t } = useTranslation();
  const message = error?.status === 0 ? t('common.networkError') : t('common.error');
  return (
    <div
      role="alert"
      className={`flex flex-col items-center gap-3 rounded-2xl bg-card shadow-card dark:shadow-none dark:ring-1 dark:ring-line p-6 text-center ${className}`}
    >
      <AlertCircle className="size-8 text-red-600 dark:text-red-400" aria-hidden />
      <p className="text-muted">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, body, children, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line bg-card p-6 text-center ${className}`}
    >
      <Icon className="size-8 text-brand-600" aria-hidden />
      {title && <p className="font-semibold">{title}</p>}
      {body && <p className="text-sm text-muted">{body}</p>}
      {children}
    </div>
  );
}

export function FullPageSpinner() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status">
      <div className="size-10 animate-spin rounded-full border-4 border-brand-200 border-t-brand-700" />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
}
