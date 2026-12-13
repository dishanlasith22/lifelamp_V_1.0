import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Accessible modal using the native <dialog> element (focus trap + Esc built in). */
export function Modal({ open, onClose, title, children }) {
  const ref = useRef(null);
  const { t } = useTranslation();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', ''); // older webviews / jsdom
    }
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      className="m-auto w-[min(92vw,28rem)] rounded-2xl bg-card p-0 text-ink shadow-menu dark:ring-1 dark:ring-line backdrop:bg-black/50"
      aria-labelledby="modal-title"
    >
      <div className="flex items-start justify-between gap-4 border-b border-line p-4">
        <h2 id="modal-title" className="text-lg font-semibold">
          {title}
        </h2>
        <button
          onClick={onClose}
          className="rounded-lg p-1 text-muted hover:bg-subtle"
          aria-label={t('common.close')}
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="p-4">{children}</div>
    </dialog>
  );
}
