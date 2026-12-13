import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import { ResourceTable, useOptions } from '../ResourceTable.jsx';
import { ErrorText, Panel, Tabs, inputCls, useAdminT } from '../ui.jsx';

export default function ProfileLists() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('age_groups');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.profile')}</h1>
      <Tabs
        label={t('nav.profile')}
        value={tab}
        onChange={setTab}
        tabs={['age_groups', 'life_situations', 'fields'].map((k) => [k, t(`profile.${k}`)])}
      />
      {tab === 'age_groups' && (
        <p className="rounded-xl border border-line bg-card p-3 text-sm">{t('profile.bandsNote')}</p>
      )}
      <ResourceTable key={tab} name={tab} title={t(`profile.${tab}`)} />
      {tab === 'age_groups' && <CopyArticles />}
    </div>
  );
}

function CopyArticles() {
  const { t } = useAdminT();
  const bands = useOptions('age_groups');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const m = useMutation({ mutationFn: () => adminApi.copyBand({ fromId: from, toId: to }) });
  const sel = (id, value, set, label) => (
    <label className="text-xs text-muted" htmlFor={id}>
      {label}
      <select
        id={id}
        className={`${inputCls} mt-0.5 w-48`}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="" />
        {(bands.data ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Panel title={t('profile.copyTitle')}>
      <div className="flex flex-wrap items-end gap-2">
        {sel('copy-from', from, setFrom, t('profile.copyFrom'))}
        {sel('copy-to', to, setTo, t('profile.copyTo'))}
        <Button
          size="sm"
          disabled={!from || !to || from === to}
          loading={m.isPending}
          onClick={() => m.mutate()}
        >
          {t('profile.copy')}
        </Button>
      </div>
      {m.isSuccess && <p className="mt-2 text-sm">{t('profile.copied', { n: m.data.copied })}</p>}
      <ErrorText error={m.error} />
    </Panel>
  );
}
