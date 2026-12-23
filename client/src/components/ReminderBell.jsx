import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlarmClock, Bell } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { formatDateTime } from '../lib/dates.js';
import { ICON_BUTTON, MENU_PANEL } from './ui/iconButton.js';

/** In-app notification bell (no push dependency; Section 2B). Polls every minute. */
export function ReminderBell({ buttonClassName = ICON_BUTTON } = {}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: endpoints.notifications,
    refetchInterval: 60_000,
  });
  const markRead = useMutation({
    mutationFn: () => endpoints.markNotificationsRead(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = q.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => {
          setOpen((v) => !v);
          if (!open && unread > 0) markRead.mutate();
        }}
        className={buttonClassName}
        aria-label={`${t('bell.title')}${unread ? ` (${unread})` : ''}`}
        aria-expanded={open}
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute -end-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className={`absolute end-0 mt-2 w-80 max-w-[90vw] ${MENU_PANEL}`}>
          <p className="px-2 py-1 font-semibold">{t('bell.title')}</p>
          {(q.data?.notifications ?? []).length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted">{t('bell.empty')}</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {q.data.notifications.map((n) => (
                <li key={n.id}>
                  <Link
                    to="/reminders"
                    onClick={() => setOpen(false)}
                    className={`flex gap-2 rounded-xl px-2 py-2 text-sm hover:bg-subtle ${n.read ? '' : 'bg-brand-50 dark:bg-brand-800/20'}`}
                  >
                    <AlarmClock className="mt-0.5 size-4 shrink-0 text-brand-700 dark:text-brand-200" aria-hidden />
                    <span>
                      {n.type === 'reminder_due'
                        ? t('bell.reminderDue', { text: n.payload?.text ?? '' })
                        : t(`bell.types.${n.type}`, { ...n.payload, defaultValue: n.type })}
                      <span className="block text-xs text-muted">
                        {formatDateTime(n.createdAt, i18n.language)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
