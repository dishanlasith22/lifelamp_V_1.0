import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlarmClock, Check, MessageCircle, Repeat, Trash2 } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { useReminders } from '../lib/useReminders.js';
import { formatDateTime, toDateInput, toTimeInput } from '../lib/dates.js';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';

const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];

function AddReminderForm() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const inAnHour = new Date(Date.now() + 60 * 60_000);
  const [text, setText] = useState('');
  const [date, setDate] = useState(toDateInput(inAnHour));
  const [time, setTime] = useState(toTimeInput(inAnHour));
  const [repeat, setRepeat] = useState('none');
  const create = useMutation({
    mutationFn: () =>
      endpoints.createReminder({
        text: text.trim(),
        dueAt: new Date(`${date}T${time}`).toISOString(), // local → UTC
        repeat: repeat === 'none' ? null : repeat,
      }),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['reminders'] });
    },
  });
  return (
    <Card className="p-4">
      <h2 className="mb-3 font-semibold">{t('reminders.add')}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) create.mutate();
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <label className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">{t('reminders.text')}</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            required
            className="h-11 w-full rounded-xl border border-line bg-card px-3"
          />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('reminders.date')}</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className="h-11 w-full rounded-xl border border-line bg-card px-3"
          />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('reminders.time')}</span>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            required
            className="h-11 w-full rounded-xl border border-line bg-card px-3"
          />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('reminders.repeat')}</span>
          <select
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            className="h-11 w-full rounded-xl border border-line bg-card px-3"
          >
            {REPEATS.map((r) => (
              <option key={r} value={r}>
                {t(`reminders.repeats.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <Button type="submit" className="w-full" loading={create.isPending} disabled={!text.trim()}>
            {t('reminders.save')}
          </Button>
        </div>
        {create.isError && (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {t('common.error')}
          </p>
        )}
      </form>
    </Card>
  );
}

function ReminderRow({ r }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['reminders'] });
  const update = useMutation({ mutationFn: (body) => endpoints.updateReminder(r.id, body), onSuccess: done });
  const remove = useMutation({ mutationFn: () => endpoints.deleteReminder(r.id), onSuccess: done });
  const overdue = r.status !== 'done' && new Date(r.dueAt) <= new Date();
  return (
    <li>
      <Card className={`p-3 ${r.status === 'done' ? 'opacity-60' : ''}`}>
        <div className="flex items-start gap-3">
          <AlarmClock
            className={`mt-0.5 size-5 shrink-0 ${overdue ? 'text-rose-600' : 'text-brand-700 dark:text-brand-200'}`}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className={`font-semibold ${r.status === 'done' ? 'line-through' : ''}`}>{r.text}</p>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
              {overdue && (
                <span className="font-semibold text-rose-700 dark:text-rose-300">
                  {t('reminders.overdue')}
                </span>
              )}
              {formatDateTime(r.dueAt, i18n.language)}
              {r.repeat && (
                <span className="inline-flex items-center gap-1">
                  <Repeat className="size-3.5" aria-hidden /> {t(`reminders.repeats.${r.repeat}`)}
                </span>
              )}
              {r.source === 'chat' && (
                <span className="inline-flex items-center gap-1">
                  <MessageCircle className="size-3.5" aria-hidden /> {t('reminders.fromChat')}
                </span>
              )}
            </p>
          </div>
        </div>
        {r.status !== 'done' && (
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => update.mutate({ snoozeMinutes: 60 })}
              loading={update.isPending && update.variables?.snoozeMinutes}
            >
              {t('reminders.snooze')}
            </Button>
            <Button size="sm" variant="soft" onClick={() => update.mutate({ status: 'done' })}>
              <Check className="size-4" aria-hidden /> {t('reminders.markDone')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => remove.mutate()}
              aria-label={`${t('reminders.delete')}: ${r.text}`}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </div>
        )}
        {r.status === 'done' && (
          <div className="mt-2 flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => remove.mutate()}
              aria-label={`${t('reminders.delete')}: ${r.text}`}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </div>
        )}
      </Card>
    </li>
  );
}

export default function Reminders() {
  const { t } = useTranslation();
  const q = useReminders();
  const list = q.data?.reminders ?? [];
  const upcoming = list.filter((r) => r.status !== 'done');
  const done = list.filter((r) => r.status === 'done');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('reminders.title')}</h1>
      <AddReminderForm />
      {q.isPending && [0, 1].map((i) => <CardSkeleton key={i} />)}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && list.length === 0 && <EmptyState icon={AlarmClock} body={t('reminders.empty')} />}
      {upcoming.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">{t('reminders.upcoming')}</h2>
          <ul className="space-y-2">
            {upcoming.map((r) => (
              <ReminderRow key={r.id} r={r} />
            ))}
          </ul>
        </section>
      )}
      {done.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">{t('reminders.done')}</h2>
          <ul className="space-y-2">
            {done.map((r) => (
              <ReminderRow key={r.id} r={r} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
