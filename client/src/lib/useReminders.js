import { useQuery } from '@tanstack/react-query';
import { endpoints } from '../api/endpoints.js';
import { isSameLocalDay } from './dates.js';

export function useReminders() {
  return useQuery({ queryKey: ['reminders'], queryFn: endpoints.reminders, staleTime: 30_000 });
}

/** Active reminders due today (or overdue and not done). */
export function todaysReminders(list = []) {
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return list.filter(
    (r) => r.status !== 'done' && (isSameLocalDay(r.dueAt) || new Date(r.dueAt) <= endOfToday),
  );
}
