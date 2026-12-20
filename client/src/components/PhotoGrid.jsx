import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from './ui/Modal.jsx';

const PROVIDER = { pexels: 'Pexels', unsplash: 'Unsplash' };

function Img({ p, className = '', onOpen, label }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`block overflow-hidden bg-subtle ${className}`}
      aria-label={label}
    >
      <img
        src={p.url}
        alt={p.alt ?? ''}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="size-full object-cover transition-opacity hover:opacity-95"
      />
    </button>
  );
}

/** Photo credit, as the Pexels / Unsplash licences ask: photographer and provider, both linked. */
export function PhotoCredit({ photos }) {
  const { t } = useTranslation();
  if (!photos?.length) return null;
  // Photo studio (0033): an AI-made picture has no photographer; it is labelled as AI-generated instead.
  const hasAi = photos.some((p) => p.provider === 'ai');
  const seen = new Set();
  const list = photos.filter((p) => {
    if (p.provider === 'ai') return false;
    const k = `${p.provider}:${p.photographer}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const link = (href, text) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">
        {text}
      </a>
    ) : (
      text
    );
  return (
    <p className="px-4 pt-1.5 text-xs text-muted">
      {hasAi && t('feed.aiPhoto')}
      {hasAi && list.length > 0 && ' · '}
      {list.length > 0 && (
        <>
          {t('feed.photosBy')}{' '}
          {list.map((p, i) => (
            <span key={`${p.provider}:${p.photographer}`}>
              {i > 0 && ', '}
              {link(p.photographerUrl, p.photographer)} /{' '}
              {link(p.providerUrl, PROVIDER[p.provider] ?? p.provider)}
            </span>
          ))}
        </>
      )}
    </p>
  );
}

/**
 * Social-post photo layouts, always a 4:3 box (the 1024 × 768 shape of AI photos): 1 → one photo; 2 → side by side; 3 → one big + two stacked;
 * 4 → a 2 × 2 grid. Edge to edge, 2px gaps. Tapping a photo opens it larger.
 */
export function PhotoGrid({ photos, title }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(null);
  const list = (photos ?? []).slice(0, 4);
  if (!list.length) return null;
  const label = (i) => t('feed.openPhoto', { n: i + 1, total: list.length, title });
  const cell = (p, i, className) => (
    <Img key={i} p={p} className={className} onOpen={() => setOpen(p)} label={label(i)} />
  );

  let grid;
  if (list.length === 1) grid = cell(list[0], 0, 'aspect-[4/3] w-full');
  else if (list.length === 2)
    grid = (
      <div className="grid aspect-[4/3] grid-cols-2 gap-0.5">
        {list.map((p, i) => cell(p, i, 'size-full'))}
      </div>
    );
  else if (list.length === 3)
    grid = (
      <div className="grid aspect-[4/3] grid-cols-3 grid-rows-2 gap-0.5">
        {cell(list[0], 0, 'col-span-2 row-span-2 size-full')}
        {cell(list[1], 1, 'size-full')}
        {cell(list[2], 2, 'size-full')}
      </div>
    );
  else
    grid = (
      <div className="grid aspect-[4/3] grid-cols-2 grid-rows-2 gap-0.5">
        {list.map((p, i) => cell(p, i, 'size-full'))}
      </div>
    );

  return (
    <div className="mt-3">
      {grid}
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={title}>
        {open && (
          <figure>
            <img
              src={open.url}
              alt={open.alt ?? ''}
              referrerPolicy="no-referrer"
              className="w-full rounded-lg"
            />
            <figcaption className="mt-2">
              <PhotoCredit photos={[open]} />
            </figcaption>
          </figure>
        )}
      </Modal>
    </div>
  );
}
