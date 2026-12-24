import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_PX = 50;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Full-screen photo viewer (social-app style): black background, the photo fitted to the screen, pinch or
 * double-tap to zoom (up to 5×), drag to move a zoomed photo, swipe left / right for the next photo, the
 * mouse wheel zooms on desktop. Esc, the X button or a swipe down (when not zoomed) closes it. Uses a native
 * <dialog> (focus trap, Esc) and locks the page scroll while open.
 */
export function PhotoViewer({ photos, index, onIndex, onClose, title, credit }) {
  const { t } = useTranslation();
  const dialogRef = useRef(null);
  const imgRef = useRef(null);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const photo = photos[index];
  const many = photos.length > 1;

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // A new photo starts fitted.
  useEffect(() => setView({ scale: 1, x: 0, y: 0 }), [index]);

  /** Keep a zoomed photo covering the screen: it can't be dragged past its own edges. */
  const bounded = useCallback((scale, x, y) => {
    const img = imgRef.current;
    if (!img || scale <= 1) return { scale: 1, x: 0, y: 0 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = img.offsetWidth * scale;
    const h = img.offsetHeight * scale;
    const mx = Math.max(0, (w - vw) / 2);
    const my = Math.max(0, (h - vh) / 2);
    return { scale, x: clamp(x, -mx, mx), y: clamp(y, -my, my) };
  }, []);

  /** Zoom to `next` keeping the screen point (cx, cy) still. */
  const zoomAt = useCallback(
    (next, cx, cy) => {
      const v = viewRef.current;
      const s = clamp(next, 1, MAX_SCALE);
      const ox = cx - window.innerWidth / 2;
      const oy = cy - window.innerHeight / 2;
      const k = s / v.scale;
      setView(bounded(s, ox - (ox - v.x) * k, oy - (oy - v.y) * k));
    },
    [bounded],
  );

  const go = useCallback(
    (d) => {
      if (!many) return;
      onIndex((index + d + photos.length) % photos.length);
    },
    [many, index, photos.length, onIndex],
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(document.dir === 'rtl' ? -1 : 1);
      else if (e.key === 'ArrowLeft') go(document.dir === 'rtl' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const onPointerDown = (e) => {
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId); // keep getting moves when the finger leaves the photo
    } catch {
      // the pointer is already gone (or not capturable here): moves still arrive while over the stage
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setAnimate(false);
    const pts = [...pointers.current.values()];
    const v = viewRef.current;
    if (pts.length === 2) {
      gesture.current = { kind: 'pinch', d0: dist(pts[0], pts[1]), m0: mid(pts[0], pts[1]), v0: v };
    } else if (pts.length === 1) {
      gesture.current = { kind: 'drag', p0: pts[0], v0: v, moved: false };
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (g.kind === 'pinch' && pts.length >= 2) {
      const m = mid(pts[0], pts[1]);
      const s = clamp((g.v0.scale * dist(pts[0], pts[1])) / g.d0, 1, MAX_SCALE);
      const ox = g.m0.x - window.innerWidth / 2;
      const oy = g.m0.y - window.innerHeight / 2;
      const k = s / g.v0.scale;
      setView(bounded(s, ox - (ox - g.v0.x) * k + (m.x - g.m0.x), oy - (oy - g.v0.y) * k + (m.y - g.m0.y)));
    } else if (g.kind === 'drag') {
      const dx = e.clientX - g.p0.x;
      const dy = e.clientY - g.p0.y;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) g.moved = true;
      if (g.v0.scale > 1) setView(bounded(g.v0.scale, g.v0.x + dx, g.v0.y + dy));
      else setView({ scale: 1, x: dx, y: Math.abs(dy) > Math.abs(dx) ? dy : 0 }); // follows the finger
    }
  };

  const onPointerUp = (e) => {
    const g = gesture.current;
    const p = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 1 && g?.kind === 'pinch') {
      // One finger left after a pinch: continue as a drag from here.
      const [rest] = [...pointers.current.values()];
      gesture.current = { kind: 'drag', p0: rest, v0: viewRef.current, moved: true };
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    setAnimate(true);
    if (!g || g.kind !== 'drag' || !p) return;
    const dx = p.x - g.p0.x;
    const dy = p.y - g.p0.y;
    if (g.v0.scale <= 1 && g.moved) {
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) && many) {
        const rtl = document.dir === 'rtl';
        go(dx < 0 !== rtl ? 1 : -1);
        return;
      }
      if (dy > SWIPE_PX * 2 && Math.abs(dy) > Math.abs(dx)) {
        onClose();
        return;
      }
      setView({ scale: 1, x: 0, y: 0 });
      return;
    }
    if (g.moved) return;
    // Double tap: zoom in at the tap, or back out.
    const now = Date.now();
    const lt = lastTap.current;
    if (now - lt.t < 300 && Math.hypot(p.x - lt.x, p.y - lt.y) < 30) {
      lastTap.current = { t: 0, x: 0, y: 0 };
      if (viewRef.current.scale > 1) setView({ scale: 1, x: 0, y: 0 });
      else zoomAt(DOUBLE_TAP_SCALE, p.x, p.y);
    } else {
      lastTap.current = { t: now, x: p.x, y: p.y };
    }
  };

  const onWheel = (e) => {
    setAnimate(false);
    zoomAt(viewRef.current.scale * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
  };

  if (!photo) return null;
  const btn =
    'absolute z-10 inline-flex size-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70';

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onCancel={onClose}
      aria-label={title}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black p-0 text-white backdrop:bg-black"
    >
      <div
        className="absolute inset-0 flex touch-none items-center justify-center select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        data-testid="photo-stage"
      >
        <img
          ref={imgRef}
          src={photo.url}
          alt={photo.alt ?? ''}
          referrerPolicy="no-referrer"
          draggable={false}
          className="max-h-full max-w-full object-contain"
          style={{
            transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
            transition: animate ? 'transform 180ms ease-out' : 'none',
            cursor: view.scale > 1 ? 'grab' : 'zoom-in',
          }}
        />
      </div>

      <button type="button" onClick={onClose} className={`${btn} end-3 top-3`} aria-label={t('common.close')}>
        <X className="size-6" aria-hidden />
      </button>
      {many && (
        <>
          <p className="absolute start-4 top-5 z-10 text-sm font-medium" aria-live="polite">
            {index + 1} / {photos.length}
          </p>
          <button
            type="button"
            onClick={() => go(-1)}
            className={`${btn} start-3 top-1/2 -translate-y-1/2 max-sm:hidden`}
            aria-label={t('feed.photoPrev')}
          >
            <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            className={`${btn} end-3 top-1/2 -translate-y-1/2 max-sm:hidden`}
            aria-label={t('feed.photoNext')}
          >
            <ChevronRight className="size-6 rtl:rotate-180" aria-hidden />
          </button>
        </>
      )}
      {credit && view.scale === 1 && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 to-transparent pt-8 pb-3 [&_a]:text-white [&_p]:text-white/80">
          {credit}
        </div>
      )}
    </dialog>
  );
}
