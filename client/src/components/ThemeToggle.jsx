import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../lib/theme.jsx';
import { ICON_BUTTON } from './ui/iconButton.js';

const ORDER = ['light', 'dark', 'system'];
const ICON = { light: Sun, dark: Moon, system: Monitor };

export function ThemeToggle({ buttonClassName = ICON_BUTTON, withLabel = false }) {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();
  const Icon = ICON[mode];
  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  return (
    <button
      onClick={() => setMode(next)}
      className={buttonClassName}
      aria-label={`${t('theme.label')}: ${t(`theme.${mode}`)}`}
      title={`${t('theme.label')}: ${t(`theme.${mode}`)}`}
    >
      <Icon className="size-5" aria-hidden />
      {withLabel && t(`theme.${mode}`)}
    </button>
  );
}
