import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import { ResourceTable } from '../ResourceTable.jsx';
import { ErrorText, Panel, inputCls, useAdminT } from '../ui.jsx';

/** My Stars job matching: the job list (users see only active jobs) and "describe a new job with AI" (draft). */
export default function Jobs() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const ai = useMutation({
    mutationFn: () => adminApi.draftJobAi(name.trim()),
    onSuccess: () => {
      setName('');
      qc.invalidateQueries({ queryKey: ['adminRows', 'job_profiles'] });
    },
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.jobs')}</h1>
      <Panel title={t('jobs.aiTitle')} description={t('jobs.aiNote')}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length >= 2) ai.mutate();
          }}
        >
          <label className="min-w-64 flex-1 text-sm">
            <span className="mb-1 block font-medium">{t('jobs.name')}</span>
            <input
              className={inputCls}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('jobs.namePlaceholder')}
            />
          </label>
          <Button type="submit" loading={ai.isPending} disabled={name.trim().length < 2}>
            <Sparkles className="size-4" aria-hidden /> {t('jobs.aiButton')}
          </Button>
        </form>
        {ai.data?.job && (
          <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300" role="status">
            {t('jobs.aiDone', { name: ai.data.job.labels?.en, key: ai.data.job.key })}
          </p>
        )}
        <ErrorText error={ai.error} />
      </Panel>
      <ResourceTable name="job_profiles" title={t('nav.jobs')} description={t('jobs.tableNote')} />
    </div>
  );
}
