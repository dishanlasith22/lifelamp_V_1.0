import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../lib/theme.jsx';

const ORDER = ['light', 'dark', 'system'];
const ICON = { light: Sun, dark: Moon, system: Monitor };

export function ThemeToggle() {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();
  const Icon = ICON[mode];
  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  return (
    <button
      onClick={() => setMode(next)}
      className="inline-flex size-10 items-center justify-center rounded-xl text-muted hover:bg-subtle"
      aria-label={`${t('theme.label')}: ${t(`theme.${mode}`)}`}
      title={`${t('theme.label')}: ${t(`theme.${mode}`)}`}
    >
      <Icon className="size-5" />
    </button>
  );
}
