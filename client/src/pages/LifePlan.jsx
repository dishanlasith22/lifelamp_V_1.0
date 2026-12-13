import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { List, Network } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Skeleton, CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { DimensionPills } from '../components/plan/DimensionPills.jsx';
import { DimensionProgress } from '../components/plan/DimensionProgress.jsx';
import { NodeDrawer } from '../components/plan/NodeDrawer.jsx';
import { WeeklyReflection } from '../components/plan/WeeklyReflection.jsx';
import { COLUMNS, columnOf, DIM_STYLE, sortNodes } from '../components/plan/dimensions.js';
import { STATUS_ICON } from '../components/plan/statusIcons.js';
import { endpoints } from '../api/endpoints.js';
import { pickLabel } from '../lib/languages.js';

// React Flow is only needed for the chart view: load it on demand.
const LifeFlowchart = lazy(() =>
  import('../components/plan/LifeFlowchart.jsx').then((m) => ({ default: m.LifeFlowchart })),
);

const VIEW_KEY = 'll_plan_view';
const readView = () => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'chart';
  } catch {
    return 'chart';
  }
};

/** Accessible list version of the flowchart (also the better fit for very small screens). */
function PlanList({ nodes, filter, onSelect }) {
  const { t, i18n } = useTranslation();
  const visible = nodes.filter((n) => !filter || n.dimension === filter || n.status === 'horizon');
  return (
    <div className="space-y-4">
      {COLUMNS.map((col) => {
        const items = sortNodes(visible.filter((n) => columnOf(n.status) === col));
        if (!items.length) return null;
        return (
          <section key={col}>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">
              {t(`plan.columns.${col}`)}
            </h3>
            <ul className="space-y-2">
              {items.map((n) => {
                const Icon = STATUS_ICON[n.status];
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(n.id)}
                      className={`flex w-full items-center gap-3 rounded-xl border border-line border-s-4 bg-card p-3 text-start hover:bg-subtle ${DIM_STYLE[n.dimension]?.border}`}
                    >
                      <Icon className="size-5 shrink-0" aria-hidden />
                      <span className="flex-1">
                        <span className="block font-medium">{pickLabel(n.title, i18n.language)}</span>
                        <span className="text-xs text-muted">{t(`plan.status.${n.status}`)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Objective 4: holistic lifetime plan as an interactive flowchart. Zero AI calls to view. */
export default function LifePlan() {
  const { t } = useTranslation();
  const plan = useQuery({ queryKey: ['plan'], queryFn: endpoints.plan });
  const [filter, setFilter] = useState(null);
  const [view, setViewState] = useState(readView);
  const [selectedId, setSelectedId] = useState(null);
  const setView = (v) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };

  const selected = plan.data?.nodes.find((n) => n.id === selectedId) ?? null;
  const viewBtn = (v, Icon, label) => (
    <button
      type="button"
      aria-pressed={view === v}
      onClick={() => setView(v)}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
        view === v ? 'bg-brand-700 text-white' : 'text-muted hover:text-ink'
      }`}
    >
      <Icon className="size-4" aria-hidden /> {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">{t('nav.plan')}</h1>
        <p className="text-muted">{t('plan.subtitle')}</p>
      </div>

      {plan.isPending && (
        <>
          <CardSkeleton />
          <Skeleton className="h-80 w-full" />
        </>
      )}
      {plan.isError && <ErrorState error={plan.error} onRetry={() => plan.refetch()} />}
      {plan.isSuccess && !plan.data.hasTemplate && (
        <EmptyState title={t('plan.noTemplate')} body={t('plan.noTemplateBody')}>
          <Link to="/onboarding" className="font-semibold text-brand-700 underline dark:text-brand-200">
            {t('plan.checkProfile')}
          </Link>
        </EmptyState>
      )}
      {plan.isSuccess && plan.data.hasTemplate && (
        <>
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('plan.dimensionsTitle')}</h2>
            <DimensionProgress dimensions={plan.data.dimensions} />
          </Card>

          <WeeklyReflection />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <DimensionPills dimensions={plan.data.dimensions} value={filter} onChange={setFilter} />
            <div className="inline-flex rounded-xl border border-line bg-card p-1">
              {viewBtn('chart', Network, t('plan.viewChart'))}
              {viewBtn('list', List, t('plan.viewList'))}
            </div>
          </div>

          {view === 'chart' ? (
            <Suspense fallback={<Skeleton className="h-[520px] w-full" />}>
              <LifeFlowchart
                nodes={plan.data.nodes}
                dimensions={plan.data.dimensions}
                filter={filter}
                onSelect={setSelectedId}
              />
            </Suspense>
          ) : (
            <PlanList nodes={plan.data.nodes} filter={filter} onSelect={setSelectedId} />
          )}
          <p className="text-xs text-muted">{t('plan.tapHint')}</p>
        </>
      )}

      {selected && (
        <NodeDrawer node={selected} dimensions={plan.data.dimensions} onClose={() => setSelectedId(null)} />
      )}
    </div>
  );
}
