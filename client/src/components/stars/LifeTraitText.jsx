import { useTranslation } from 'react-i18next';

/** "Likes: work with hands" / "Shows: patience" ... (also used in "What LifeLamp knows about me"). */
export function LifeTraitText({ trait, kind, value }) {
  const { t } = useTranslation();
  const name = kind === 'style' ? t(`stars.jobs.style.${trait}`) : t(`stars.traits.name.${trait}`);
  const how = t(`stars.jobs.life.${kind}.${value > 0 ? 'plus' : 'minus'}${Math.abs(value) === 2 ? 'Strong' : ''}`);
  return `${how}: ${name}`;
}
