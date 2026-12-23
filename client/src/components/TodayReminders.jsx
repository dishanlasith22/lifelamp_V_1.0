import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlarmClock } from 'lucide-react';
import { todaysReminders, useReminders } from '../lib/useReminders.js';
import { formatTime } from '../lib/dates.js';

/** "Today" strip: reminders due today / overdue. Used on Home and in the right rail. */
export function TodayReminders({ compact = false }) {
  const { t, i18n } = useTranslation();
  const q = useReminders();
  const today = todaysReminders(q.data?.reminders);
  if (compact && today.length === 0) return <p className="text-sm text-muted">{t('rail.todayEmpty')}</p>;
  if (today.length === 0) return null;
  return (
    <ul className={compact ? 'space-y-1' : 'flex gap-2 overflow-x-auto pb-1'}>
      {today.map((r) => (
        <li key={r.id} className={compact ? '' : 'shrink-0'}>
          <Link
            to="/reminders"
            className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-sm hover:bg-subtle"
          >
            <AlarmClock className="size-4 text-brand-700 dark:text-brand-200" aria-hidden />
            <span className="font-medium">{r.text}</span>
            <span className="text-muted">{formatTime(r.dueAt, i18n.language)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
