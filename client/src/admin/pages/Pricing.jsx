import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { endpoints } from '../../api/endpoints.js';
import { Panel, fmtNum, inputCls, useAdminT } from '../ui.jsx';
import { SettingsGroups, useSettings } from './SettingsPage.jsx';

/** Monthly cost preview from the live settings (4.33 weeks per month). */
function Preview() {
  const { t } = useAdminT();
  const q = useSettings();
  const packages = useQuery({ queryKey: ['packages'], queryFn: endpoints.packages, retry: false });
  const [u, setU] = useState({ chat: 20, tokens: 2000, searches: 12, matches: 2 });
  if (!q.data) return null;
  const v = Object.fromEntries(q.data.settings.map((s) => [s.key, s.value]));
  const free = v.weekly_free ?? {};
  const cost = v.point_costs ?? {};
  const over = (n, f) => Math.max(0, n - (Number(f) || 0));
  const weekly =
    u.chat * u.tokens +
    over(u.searches, free.goods_searches) * (cost.goods_search ?? 0) +
    over(u.matches, free.match_chats) * (cost.match_chat_open ?? 0);
  const points = Math.round(weekly * 4.33);
  const usd = (points / 1_000_000) * (v.tokens_usd_per_million ?? 3);
  const rate = packages.data?.piUsd || v.pi_usd_estimate || null; // OKX price now, else the estimate
  const pi = rate ? usd / rate : null;
  const field = (k, label) => (
    <label className="text-xs text-muted" key={k}>
      {label}
      <input
        type="number"
        min={0}
        className={`${inputCls} mt-0.5 w-28`}
        value={u[k]}
        onChange={(e) => setU((s) => ({ ...s, [k]: Math.max(0, Number(e.target.value) || 0) }))}
      />
    </label>
  );
  return (
    <Panel title={t('pricing.preview')} description={t('pricing.previewIntro')}>
      <div className="flex flex-wrap gap-3">
        {field('chat', t('pricing.chatPerWeek'))}
        {field('tokens', t('pricing.tokensPerChat'))}
        {field('searches', t('pricing.searchesPerWeek'))}
        {field('matches', t('pricing.matchChatsPerWeek'))}
      </div>
      <div className="mt-3 rounded-xl bg-subtle p-3" aria-live="polite">
        <p className="text-xl font-bold tabular-nums">
          {t('pricing.pointsPerMonth', { points: fmtNum(points) })}
        </p>
        {pi != null && (
          <p className="text-sm tabular-nums">{t('pricing.piPerMonth', { pi: fmtNum(pi, 3) })}</p>
        )}
        <p className="text-sm tabular-nums">{t('pricing.usdPerMonth', { usd: fmtNum(usd, 2) })}</p>
      </div>
    </Panel>
  );
}

export default function Pricing() {
  const { t } = useAdminT();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.pricing')}</h1>
      <p className="text-sm text-muted">{t('pricing.intro')}</p>
      <Preview />
      <SettingsGroups groups={['pricing']} />
    </div>
  );
}
