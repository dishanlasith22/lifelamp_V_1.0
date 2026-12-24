import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, Lock } from 'lucide-react';
import { Card } from './ui/Card.jsx';
import { Icon } from './ui/Icon.jsx';
import { PhotoCredit, PhotoGrid } from './PhotoGrid.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { pickLabel } from '../lib/languages.js';

/** The card's "profile picture": the main category's picture, else its icon. */
function Avatar({ category }) {
  if (category?.imageUrl) {
    return (
      <img
        src={category.imageUrl}
        alt=""
        loading="lazy"
        className="size-10 shrink-0 rounded-full object-cover ring-1 ring-line"
      />
    );
  }
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white">
      {category?.icon ? (
        <Icon name={category.icon} className="size-5" />
      ) : (
        <BookOpen className="size-5" aria-hidden />
      )}
    </span>
  );
}

/**
 * Article card in the social-post style (feed, landing page and starter lessons):
 * header = category picture + article title + sub category name (small, grey); then the text, cut to
 * 6 lines with "See more"; then the photos (text above photos); then theory & sources, the photo
 * credit and the footer (action bar). `locked` shows only the summary with a sign-in gate.
 * FeedCard passes `chips` (extra meta after the sub category) and `onExpand` (called on each "See more"). No quiz or action step is shown (admin
 * decision, Dec 2026).
 */
/**
 * Height (px) that ends just below the last text line lying fully inside the 6-line limit, or 0 when
 * lines can't be measured (then the CSS limit applies). Lines are read from the text's own boxes.
 */
function wholeLinesCut(el) {
  const lh = parseFloat(getComputedStyle(el).lineHeight);
  if (!lh || typeof document.createRange !== 'function') return 0;
  const limit = lh * 6;
  const top = el.getBoundingClientRect().top;
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let best = 0;
  let next = Infinity; // top of the first line below the limit
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (!r.height) continue;
      const bottom = r.bottom - top;
      if (bottom <= limit + 1) best = Math.max(best, bottom);
      else next = Math.min(next, r.top - top);
    }
  }
  if (!best || next === Infinity) return 0;
  return Math.floor(Math.min(best + 2, Math.max(best, next))); // room for descenders, never into the next line
}

export function ArticleCard({
  article,
  locked = false,
  footer = null,
  chips = null,
  onExpand = null,
  defaultExpanded = false,
}) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [overflows, setOverflows] = useState(true);
  const [showSources, setShowSources] = useState(false);
  const textRef = useRef(null);
  const refs = Array.isArray(article.source_refs) ? article.source_refs : [];
  const photos = Array.isArray(article.photos) ? article.photos : [];
  const sub = article.topic_labels
    ? pickLabel(article.topic_labels, i18n.language)
    : String(article.discipline ?? '').replace(/_/g, ' ');

  // "See more" only when the text is longer than 6 lines (always shown where layout can't be measured).
  // The cut is moved up to the bottom of the last whole line that fits, so no line is shown cut in half
  // (gaps between paragraphs, headings and lists are not whole lines).
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    if (expanded) {
      el.style.maxHeight = '';
      return;
    }
    const measure = () => {
      const cut = wholeLinesCut(el);
      const px = cut ? `${cut}px` : '';
      if (el.style.maxHeight !== px) el.style.maxHeight = px;
      setOverflows(el.clientHeight === 0 || el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, article.body_md]);

  return (
    <Card as="article" className="feed-post overflow-hidden">
      <div className="px-3 pt-3 sm:px-4">
        <header className="mb-2 flex items-center gap-2">
          <Avatar category={article.category} />
          <div className="min-w-0">
            <h3 lang={article.language} className="article-title text-[15px] leading-tight font-semibold">
              {article.title}
            </h3>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
              <span className="capitalize">{sub}</span>
              {chips}
            </p>
          </div>
        </header>

        {locked ? (
          <>
            <p lang={article.language} className="article-body">
              {article.summary}
            </p>
            <div className="mt-3 flex items-center gap-2 text-sm font-medium text-muted">
              <Lock className="size-4" aria-hidden /> {t('landing.gateTitle')}
            </div>
          </>
        ) : (
          <>
            <div
              ref={textRef}
              lang={article.language}
              className={`article-body ${expanded ? '' : 'article-clamp'}`}
              data-testid="article-text"
            >
              <p>{article.summary}</p>
              {article.body_md && (
                <div className="mt-2">
                  <Markdown text={article.body_md} />
                </div>
              )}
            </div>
            {(expanded || overflows) && (
              <button
                type="button"
                onClick={() => {
                  if (!expanded) onExpand?.();
                  setExpanded((v) => !v);
                }}
                className="mt-1 text-sm font-semibold text-blue-600 hover:underline dark:text-blue-300"
                aria-expanded={expanded}
              >
                {expanded ? t('common.showLess') : t('common.readMore')}
              </button>
            )}
          </>
        )}
      </div>

      {!locked && <PhotoGrid photos={photos} title={article.title} />}
      {!locked && <PhotoCredit photos={photos} />}

      {!locked && (
        <div className="px-3 pt-2 pb-2 sm:px-4">
          <button
            type="button"
            onClick={() => setShowSources((v) => !v)}
            className="flex w-full items-center justify-between text-start text-xs text-muted"
            aria-expanded={showSources}
          >
            <span>
              <span className="font-semibold text-ink">{t('common.theory')}:</span> {article.theory_name}
            </span>
            <ChevronDown
              className={`size-4 shrink-0 transition-transform ${showSources ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </button>
          {showSources && refs.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm text-muted">
              {refs.map((r, i) => (
                <li key={i}>
                  <cite className="not-italic font-medium text-ink">{r.title}</cite> — {r.author_or_org}
                  {r.year ? ` (${r.year})` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {footer}
    </Card>
  );
}
