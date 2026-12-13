import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, fmtDay, inputCls, useAdminT } from '../ui.jsx';

/** Category checklist with search (used for reviewers and the bulk generator). */
export function CategoryPicker({ categories, value, onChange, counts }) {
  const { t } = useAdminT();
  const [q, setQ] = useState('');
  const shown = categories.filter((c) =>
    `${c.labels?.en ?? ''} ${c.key}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          className={`${inputCls} max-w-xs`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('studio.searchCategories')}
          aria-label={t('studio.searchCategories')}
        />
        <span className="text-xs text-muted">{t('studio.selectedCats', { n: value.length })}</span>
      </div>
      <ul className="grid max-h-72 gap-1 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((c) => (
          <li key={c.id}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-subtle">
              <input
                type="checkbox"
                className="size-4 accent-brand-700"
                checked={value.includes(c.id)}
                onChange={() => toggle(c.id)}
              />
              <span className="flex-1 truncate text-sm">{c.labels?.en ?? c.key}</span>
              {counts?.[c.id] != null && (
                <span className="text-xs text-muted">{t('studio.topics', { n: counts[c.id] })}</span>
              )}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Reviewers() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['adminReviewers'], queryFn: adminApi.reviewers });
  const options = useQuery({
    queryKey: ['adminStudioOptions'],
    queryFn: adminApi.studioOptions,
    staleTime: 5 * 60_000,
  });
  const [username, setUsername] = useState('');
  const [cats, setCats] = useState([]);
  const done = (data) => {
    qc.setQueryData(['adminReviewers'], data);
    setUsername('');
    setCats([]);
  };
  const grant = useMutation({
    mutationFn: () => adminApi.grantReviewer({ username, categoryIds: cats }),
    onSuccess: done,
  });
  const revoke = useMutation({
    mutationFn: adminApi.revokeReviewer,
    onSuccess: (d) => qc.setQueryData(['adminReviewers'], d),
  });
  const categories = options.data?.categories ?? [];

  return (
    <div className="space-y-4">
      <Panel title={t('articles.reviewers')} description={t('articles.reviewersIntro')}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            grant.mutate();
          }}
        >
          <label className="block max-w-xs text-sm font-medium">
            {t('articles.username')}
            <input
              className={`${inputCls} mt-1`}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="@username"
              autoComplete="off"
              required
            />
          </label>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t('articles.categories')}</legend>
            <CategoryPicker categories={categories} value={cats} onChange={setCats} />
          </fieldset>
          <ErrorText error={grant.error} />
          <Button type="submit" disabled={!username.trim() || cats.length === 0} loading={grant.isPending}>
            {t('articles.grant')}
          </Button>
        </form>
      </Panel>
      <Panel>
        {list.isPending ? (
          <CardSkeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.reviewers.length === 0 ? (
          <p className="text-sm text-muted">{t('articles.noReviewers')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.reviewers.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-semibold">@{r.pi_username}</span>
                <span className="text-xs text-muted">{fmtDay(r.last_seen_at)}</span>
                <span className="flex flex-1 flex-wrap gap-1">
                  {r.categories.map((c) => (
                    <span key={c.id} className="rounded-full bg-subtle px-2 py-0.5 text-xs">
                      {c.label ?? c.key}
                    </span>
                  ))}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setUsername(r.pi_username);
                    setCats(r.categories.map((c) => c.id));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  {t('articles.edit')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    window.confirm(t('articles.confirmRevoke', { name: r.pi_username })) &&
                    revoke.mutate(r.id)
                  }
                >
                  {t('articles.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <ErrorText error={revoke.error} />
      </Panel>
    </div>
  );
}
