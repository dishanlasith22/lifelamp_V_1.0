import { useTranslation } from 'react-i18next';
import {
  Briefcase,
  CalendarCheck,
  GraduationCap,
  HeartHandshake,
  Home,
  Sparkles,
  Stethoscope,
} from 'lucide-react';

export const ROLE_ICONS = {
  auto: Sparkles,
  friend: HeartHandshake,
  assistant: CalendarCheck,
  teacher: GraduationCap,
  parent: Home,
  mentor: Briefcase,
  doctor: Stethoscope,
};
const ORDER = ['auto', 'friend', 'assistant', 'teacher', 'parent', 'mentor', 'doctor'];

export function RoleChips({ value, onChange }) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t('chat.roleLabel')}
      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
    >
      {ORDER.map((key) => {
        const Icon = ROLE_ICONS[key];
        const active = value === key;
        return (
          <button
            key={key}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(key)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold transition-colors ${
              active
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-line bg-card text-ink hover:bg-subtle'
            }`}
          >
            <Icon className="size-4" aria-hidden />
            {key === 'auto' ? t('chat.auto') : t(`roles.${key}.name`)}
          </button>
        );
      })}
    </div>
  );
}
