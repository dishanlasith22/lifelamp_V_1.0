// My Stars, stage 2: the AI guide to the saved chart. Written once per chart and language for a points price,
// then cached on the server (reading it again is free).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BookOpen, Briefcase, Compass, Sparkles, Sprout, Star, Zap } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { useTopUp } from '../../lib/topup.jsx';
import { pickLabel } from '../../lib/languages.js';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { ErrorState } from '../ui/States.jsx';

function Section({ icon: Icon, title, children }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-5 text-accent" aria-hidden /> {title}
      </h3>
      {children}
    </section>
  );
}

function Points({ items }) {
  if (!items?.length) return null;
  return (
    <ul className="space-y-1.5">
      {items.map((x) => (
        <li key={x} className="flex gap-2">
          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
          <span>{x}</span>
        </li>
      ))}
    </ul>
  );
}

/** The written guide. `categories` = the catalog (for the "learn more" links). */
export function Guide({ guide, categories = [] }) {
  const { t, i18n } = useTranslation();
  const cats = guide.career.suggested_categories
    .map((k) => categories.find((c) => c.key === k))
    .filter(Boolean);
  return (
    <Card className="space-y-5 p-4 leading-relaxed">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Sparkles className="size-5 text-accent" aria-hidden /> {t('stars.guide.title')}
        </h2>
        <p className="mt-1 text-muted">{guide.intro}</p>
      </div>

      <Section icon={Star} title={t('stars.guide.personality')}>
        <p>{guide.personality.summary}</p>
        <h4 className="text-sm font-semibold">{t('stars.guide.strengths')}</h4>
        <Points items={guide.personality.strengths} />
        <h4 className="text-sm font-semibold">{t('stars.guide.growth')}</h4>
        <Points items={guide.personality.growth} />
      </Section>

      <Section icon={Briefcase} title={t('stars.guide.career')}>
        <p>{guide.career.summary}</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {guide.career.fields.map((f) => (
            <li key={f.name} className="rounded-xl border border-line p-3">
              <p className="font-semibold">{f.name}</p>
              <p className="text-sm text-muted">{f.why}</p>
            </li>
          ))}
        </ul>
        <p className="text-sm">
          <span className="font-semibold">{t('stars.guide.workStyle')}: </span>
          {guide.career.work_style}
        </p>
        {cats.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">{t('stars.guide.learnMore')}</span>
            {cats.map((c) => (
              <Link
                key={c.key}
                to="/categories"
                className="rounded-full bg-chip px-3 py-1 font-medium hover:bg-hover"
              >
                {pickLabel(c.labels, i18n.language)}
              </Link>
            ))}
          </div>
        )}
      </Section>

      {guide.yogas.length > 0 && (
        <Section icon={Zap} title={t('stars.guide.yogas')}>
          <ul className="space-y-2">
            {guide.yogas.map((y) => (
              <li
                key={y.key + y.name}
                className={`rounded-xl p-3 ${y.kind === 'challenge' ? 'bg-amber-50 dark:bg-amber-950/40' : 'bg-chip'}`}
              >
                <p className="font-semibold">
                  {y.name}
                  {y.kind === 'challenge' && (
                    <span className="ms-2 text-xs font-normal text-muted">{t('stars.guide.growthArea')}</span>
                  )}
                </p>
                <p className="text-sm">{y.meaning}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section icon={Sprout} title={t('stars.guide.strength')}>
        <p>{guide.strength.summary}</p>
      </Section>

      <Section icon={Compass} title={t('stars.guide.period')}>
        <p>{guide.current_period.summary}</p>
        <h4 className="text-sm font-semibold">{t('stars.guide.focus')}</h4>
        <Points items={guide.current_period.focus} />
        <p className="text-sm text-muted">{guide.current_period.next}</p>
      </Section>

      <p className="rounded-xl bg-chip p-3 text-sm">{guide.closing}</p>
      <p className="text-xs text-muted">{t('stars.guide.aiNote')}</p>
    </Card>
  );
}

export function StarsGuide() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { openTopUp } = useTopUp();
  const q = useQuery({ queryKey: ['starsGuide'], queryFn: endpoints.starsGuide });
  const hasGuide = Boolean(q.data?.guide);
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: endpoints.catalog, enabled: hasGuide });
  const write = useMutation({
    mutationFn: endpoints.createStarsGuide,
    onSuccess: (r) => {
      qc.setQueryData(['starsGuide'], (old) => ({ ...old, guide: r.guide }));
      if (r.charged) {
        qc.invalidateQueries({ queryKey: ['wallet'] });
        qc.invalidateQueries({ queryKey: ['me'] });
      }
    },
    onError: (err) => err.code === 'INSUFFICIENT_POINTS' && openTopUp({ needed: err.details?.needed }),
  });

  if (q.isPending) return <CardSkeleton />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (hasGuide) return <Guide guide={q.data.guide} categories={catalog.data?.categories} />;

  const err = write.error && write.error.code !== 'INSUFFICIENT_POINTS' ? write.error : null;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <BookOpen className="size-5 text-accent" aria-hidden /> {t('stars.guide.title')}
      </h2>
      <p>{t('stars.guide.offer')}</p>
      <ul className="list-inside list-disc text-sm text-muted">
        <li>{t('stars.guide.offerPersonality')}</li>
        <li>{t('stars.guide.offerCareer')}</li>
        <li>{t('stars.guide.offerYogas')}</li>
        <li>{t('stars.guide.offerPeriod')}</li>
      </ul>
      <p className="text-sm text-muted">
        {t('stars.guide.price', {
          count: q.data.cost,
          tokens: Number(q.data.cost).toLocaleString(i18n.language),
        })}
      </p>
      {write.isPending ? (
        <p className="rounded-xl bg-chip p-3 text-sm" role="status">
          {t('stars.guide.writing')}
        </p>
      ) : (
        <Button onClick={() => write.mutate()}>
          <Sparkles className="size-4" aria-hidden />{' '}
          {t('stars.guide.write', {
            count: q.data.cost,
            tokens: Number(q.data.cost).toLocaleString(i18n.language),
          })}
        </Button>
      )}
      {err && (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {err.code === 'AI_RESTING' ? t('stars.guide.resting') : t('stars.guide.failed')}
        </p>
      )}
    </Card>
  );
}
