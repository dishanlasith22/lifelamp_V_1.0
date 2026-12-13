import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Download, Trash2 } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { Button } from './ui/Button.jsx';
import { Modal } from './ui/Modal.jsx';

/** Data export and account deletion (Section 12.5). */
export function AccountData() {
  const { t } = useTranslation();
  const { session, signOut } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const username = session?.user?.piUsername ?? '';

  const exp = useMutation({
    mutationFn: endpoints.exportMyData,
    onSuccess: (data) => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `lifelamp-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    },
  });
  const del = useMutation({
    mutationFn: () => endpoints.deleteAccount(confirm.trim()),
    onSuccess: () => {
      signOut();
      nav('/', { replace: true });
    },
  });
  const matches = confirm.trim().toLowerCase() === username.toLowerCase() && username !== '';

  return (
    <section
      className="space-y-4 rounded-2xl bg-card shadow-card dark:shadow-none dark:ring-1 dark:ring-line p-4"
      aria-labelledby="my-data-title"
    >
      <h2 id="my-data-title" className="text-lg font-semibold">
        {t('privacy.data.title')}
      </h2>
      <div>
        <p className="text-sm text-muted">{t('privacy.data.exportBody')}</p>
        <Button className="mt-2" variant="secondary" loading={exp.isPending} onClick={() => exp.mutate()}>
          <Download className="size-4" aria-hidden /> {t('privacy.data.export')}
        </Button>
        {exp.isError && (
          <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">
            {exp.error.code === 'RATE_LIMITED' ? t('privacy.data.exportLimit') : t('common.error')}
          </p>
        )}
      </div>
      <div className="border-t border-line pt-4">
        <p className="text-sm text-muted">{t('privacy.data.deleteBody')}</p>
        <Button className="mt-2" variant="danger" onClick={() => setOpen(true)}>
          <Trash2 className="size-4" aria-hidden /> {t('privacy.data.delete')}
        </Button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={t('privacy.data.deleteTitle')}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (matches) del.mutate();
          }}
        >
          <p className="text-sm">{t('privacy.data.deleteWarning')}</p>
          <label htmlFor="del-confirm" className="block text-sm font-medium">
            {t('privacy.data.typeUsername', { username })}
          </label>
          <input
            id="del-confirm"
            autoComplete="off"
            className="w-full rounded-xl border border-line bg-card px-3 py-2"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          {del.isError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {t('common.error')}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="danger" disabled={!matches} loading={del.isPending}>
              {t('privacy.data.deleteConfirm')}
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
