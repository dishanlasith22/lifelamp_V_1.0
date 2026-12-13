import { useState } from 'react';
import { ResourceTable, useOptions } from '../ResourceTable.jsx';
import { Panel, Tabs, inputCls, useAdminT } from '../ui.jsx';
import { SettingEditor, useSettings } from './SettingsPage.jsx';

export default function Plans() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('plan_templates');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.plans')}</h1>
      <Tabs
        label={t('nav.plans')}
        value={tab}
        onChange={setTab}
        tabs={[
          ['plan_templates', t('plans.templates')],
          ['plan_nodes', t('plans.nodes')],
          ['dimension_levels', t('plans.levels')],
          ['lifetime', t('plans.lifetime')],
        ]}
      />
      {tab === 'plan_nodes' ? (
        <NodesByTemplate />
      ) : tab === 'lifetime' ? (
        <Lifetime />
      ) : (
        <ResourceTable
          key={tab}
          name={tab}
          title={t(tab === 'plan_templates' ? 'plans.templates' : 'plans.levels')}
        />
      )}
    </div>
  );
}

function NodesByTemplate() {
  const { t } = useAdminT();
  const templates = useOptions('plan_templates');
  const [id, setId] = useState('');
  return (
    <div className="space-y-4">
      <Panel>
        <label className="text-sm font-medium" htmlFor="tpl">
          {t('plans.templates')}
        </label>
        <select
          id="tpl"
          className={`${inputCls} mt-1 max-w-md`}
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="" />
          {(templates.data ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Panel>
      {id && (
        <ResourceTable
          key={id}
          name="plan_nodes"
          title={t('plans.nodes')}
          fixed={{ template_id: id }}
          pageSize={100}
        />
      )}
    </div>
  );
}

function Lifetime() {
  const q = useSettings();
  const s = q.data?.settings.find((x) => x.key === 'lifetime_instructions');
  return s ? <SettingEditor setting={s} /> : null;
}
