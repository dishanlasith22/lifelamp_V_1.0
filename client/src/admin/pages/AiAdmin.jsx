import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Power } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import { ResourceTable } from '../ResourceTable.jsx';
import { ErrorText, Panel, SimpleTable, Tabs, fmtNum, useAdminT } from '../ui.jsx';

function Models({ role }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['adminAiModels'], queryFn: adminApi.aiModels });
  const kill = useMutation({
    mutationFn: (on) => adminApi.saveSetting('ai_kill_switch', on),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminAiModels'] });
      qc.invalidateQueries({ queryKey: ['adminSettings'] });
      qc.invalidateQueries({ queryKey: ['adminOverview'] });
    },
  });
  if (!q.data) return null;
  const on = q.data.ai_kill_switch;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title={t('ai.models')} description={t('ai.modelsNote')}>
        <SimpleTable
          rows={Object.entries(q.data.models).map(([purpose, model]) => ({ purpose, model }))}
          columns={['purpose', 'model']}
          labels={{ purpose: t('ai.purpose'), model: t('ai.model') }}
        />
        <p className="mt-2 text-sm text-muted">{t('ai.globalCap', { n: fmtNum(q.data.daily_global_cap) })}</p>
      </Panel>
      <Panel title={t('ai.killSwitch')} description={t('ai.killSwitchNote')}>
        <p className={`mb-3 font-semibold ${on ? 'text-red-700 dark:text-red-300' : ''}`}>
          {on ? 'ON' : 'OFF'}
        </p>
        {role === 'super_admin' ? (
          <Button
            variant={on ? 'primary' : 'danger'}
            loading={kill.isPending}
            onClick={() => (on || window.confirm(t('ai.confirmKill'))) && kill.mutate(!on)}
          >
            <Power className="size-4" aria-hidden /> {on ? t('ai.turnOff') : t('ai.turnOn')}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t('settings.superOnly')}</p>
        )}
        <ErrorText error={kill.error} />
      </Panel>
    </div>
  );
}

export default function AiAdmin({ role }) {
  const { t } = useAdminT();
  const [tab, setTab] = useState('ai_roles');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.ai')}</h1>
      <Models role={role} />
      <Tabs
        label={t('nav.ai')}
        value={tab}
        onChange={setTab}
        tabs={[
          ['ai_roles', t('ai.roles')],
          ['model_pricing', t('ai.pricing')],
        ]}
      />
      <ResourceTable key={tab} name={tab} title={tab === 'ai_roles' ? t('ai.roles') : t('ai.pricing')} />
    </div>
  );
}
