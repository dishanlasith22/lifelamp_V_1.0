import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, Footprints, Lock } from 'lucide-react';
import { Card } from './ui/Card.jsx';
import { Markdown } from '../lib/markdown.jsx';

/**
 * Article card (landing page, starter lessons, and the base of FeedCard). `locked` shows only the
 * summary with a sign-in gate. FeedCard passes `chips` (extra header chips), `actionSlot` (replaces
 * the plain action block) and `children` (quiz etc., shown when expanded).
 */
export function ArticleCard({
  article,
  locked = false,
  footer = null,
  chips = null,
  actionSlot = null,
  children = null,
  defaultExpanded = false,
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showSources, setShowSources] = useState(false);
  const refs = Array.isArray(article.source_refs) ? article.source_refs : [];

  return (
    <Card as="article" className="overflow-hidden">
      <div className="px-4 pt-3 pb-4">
        {/* Post-style header: round icon, discipline as the "author", meta line under it. */}
        <div className="mb-3 flex items-center gap-2">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white">
            <BookOpen className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold capitalize">
              {String(article.discipline ?? '').replace(/_/g, ' ')}
            </p>
            {chips && <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">{chips}</div>}
          </div>
        </div>
        <h3 className="text-lg font-semibold">{article.title}</h3>
        <p className="mt-1">{article.summary}</p>

        {locked ? (
          <div className="mt-4 flex items-center gap-2 text-sm font-medium text-muted">
            <Lock className="size-4" aria-hidden /> {t('landing.gateTitle')}
          </div>
        ) : (
          <>
            {expanded && (
              <div className="mt-3">
                <Markdown text={article.body_md} />
              </div>
            )}
            <button
              onClick={() => setExpanded((v) => !v)}
              className="mt-3 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-200"
              aria-expanded={expanded}
            >
              {expanded ? t('common.showLess') : t('common.readMore')}
            </button>

            {expanded && children}

            {expanded && actionSlot}
            {expanded && !actionSlot && article.action_step && (
              <div className="mt-4 flex gap-3 rounded-xl bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
                <Footprints className="mt-0.5 size-5 shrink-0" aria-hidden />
                <div>
                  <p className="text-sm font-semibold">{t('common.todayAction')}</p>
                  <p className="text-sm">{article.action_step}</p>
                </div>
              </div>
            )}

            <div className="mt-4 border-t border-line pt-3">
              <button
                onClick={() => setShowSources((v) => !v)}
                className="flex w-full items-center justify-between text-start text-sm text-muted"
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
          </>
        )}
      </div>
      {footer}
    </Card>
  );
}
