import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, inputCls, useAdminT } from '../ui.jsx';

export const FEED_TYPES = ['weakness', 'hobby', 'age_essential', 'tech', 'world'];
export const DISCIPLINES = [
  'psychology',
  'mental_health',
  'health',
  'finance',
  'economics',
  'law',
  'safety',
  'skills',
  'tech',
  'world',
];
const SENSITIVE = ['health', 'mental_health', 'law', 'safety', 'finance'];

export const toKey = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
const KEY = /^[a-z][a-z0-9_]{1,59}$/;

const topicOf = (t) => ({
  topic_key: toKey(t.topic_key || t.key || t.label_en || t.label || t.name),
  label_en: String(t.label_en ?? t.label ?? t.name ?? t.labels?.en ?? t.topic_key ?? '').trim(),
  feed_type: FEED_TYPES.includes(t.feed_type) ? t.feed_type : 'hobby',
  discipline: DISCIPLINES.includes(t.discipline) ? t.discipline : 'skills',
  country_sensitive: Boolean(t.country_sensitive),
  situation_sensitive: Boolean(t.situation_sensitive),
  min_age: Number(t.min_age) >= 18 ? Math.min(100, Number(t.min_age)) : 18,
  include: true,
});
const categoryOf = (c) => ({
  key: toKey(c.key || c.label_en || c.label || c.name),
  label_en: String(c.label_en ?? c.label ?? c.name ?? c.labels?.en ?? c.key ?? '').trim(),
  description: String(c.description ?? '').trim(),
  topics: (c.topics ?? []).map((t) => (typeof t === 'string' ? topicOf({ label_en: t }) : topicOf(t))),
});

/**
 * Parse pasted text into categories. Accepts the assistant's JSON ({suggestions}, {categories} or an array)
 * or plain text:
 *   Category: Vehicle care
 *   - Tyre safety | safety | weakness
 *   - Engine oil basics
 */
export function parseCatalog(text) {
  const s = text.trim();
  if (!s) return [];
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const j = JSON.parse(s);
      const list = Array.isArray(j) ? j : (j.suggestions ?? j.categories ?? [j]);
      return list.map(categoryOf).filter((c) => c.label_en);
    } catch {
      // not JSON: fall through to the text format
    }
  }
  const out = [];
  let cur = null;
  for (const raw of s.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cat =
      line.match(/^(?:#+\s*)?(?:category|කාණ්ඩය|வகை)\s*[:：-]\s*(.+)$/i) ?? line.match(/^#+\s*(.+)$/);
    const topic = line.match(/^(?:[-*•]|\d+[.)])\s*(.+)$/);
    if (cat) {
      const [name, key] = splitKey(cat[1]);
      cur = { key: key || toKey(name), label_en: name, description: '', topics: [] };
      out.push(cur);
    } else if (topic) {
      if (!cur) {
        cur = { key: '', label_en: '', description: '', topics: [] };
        out.push(cur);
      }
      const [first, ...rest] = topic[1].split('|').map((x) => x.trim());
      const [name, key] = splitKey(first.replace(/\*\*/g, '').split(/\s[–—:]\s/)[0]);
      const t = topicOf({ label_en: name, topic_key: key || name });
      for (const r of rest.map((x) => x.toLowerCase())) {
        if (DISCIPLINES.includes(r)) t.discipline = r;
        else if (FEED_TYPES.includes(r)) t.feed_type = r;
        else if (/country/.test(r)) t.country_sensitive = true;
      }
      cur.topics.push(t);
    }
  }
  return out.filter((c) => c.topics.length || c.label_en);
}

/** "Vehicle care (vehicle_care)" → ['Vehicle care', 'vehicle_care'] */
function splitKey(s) {
  const m = String(s).match(/^(.*?)\s*[([`]([a-z][a-z0-9_]+)[)\]`]\s*$/);
  return m ? [m[1].trim(), m[2]] : [String(s).trim(), ''];
}

export const catalogToText = (cats) =>
  cats
    .map(
      (c) =>
        `Category: ${c.label_en} (${c.key})\n` +
        c.topics
          .map(
            (t) =>
              `- ${t.label_en} (${t.topic_key}) | ${t.discipline} | ${t.feed_type}${t.country_sensitive ? ' | country' : ''}`,
          )
          .join('\n'),
    )
    .join('\n\n');

const toPayload = (cats) =>
  cats
    .filter((c) => c.include !== false)
    .map((c) => ({
      key: c.key,
      labels: { en: c.label_en },
      ...(c.description ? { description: c.description.slice(0, 300) } : {}),
      topics: c.topics
        .filter((t) => t.include)
        .map((t) => ({
          topic_key: t.topic_key,
          labels: { en: t.label_en },
          feed_type: t.feed_type,
          discipline: t.discipline,
          country_sensitive: t.country_sensitive,
          situation_sensitive: t.situation_sensitive,
          min_age: t.min_age,
        })),
    }));

function useImport(onDone) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cats) => adminApi.studioImport(toPayload(cats)),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['adminStudioOptions'] });
      qc.invalidateQueries({ queryKey: ['adminResource'] });
      onDone?.(r);
    },
  });
}

/** Editable preview of categories + topics (keys, names, type, discipline, country flag, include). */
export function CatalogEditor({ value, onChange }) {
  const { t } = useAdminT();
  const setCat = (i, patch) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const setTopic = (i, k, patch) =>
    setCat(i, { topics: value[i].topics.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
  return (
    <div className="space-y-4">
      {value.map((c, i) => (
        <div key={i} className="rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">
              {t('studio.label')}
              <input
                className={`${inputCls} mt-0.5 w-56`}
                value={c.label_en}
                onChange={(e) => setCat(i, { label_en: e.target.value })}
              />
            </label>
            <label className="text-xs text-muted">
              {t('studio.key')}
              <input
                className={`${inputCls} mt-0.5 w-48 font-mono ${KEY.test(c.key) ? '' : 'border-red-600'}`}
                value={c.key}
                onChange={(e) => setCat(i, { key: e.target.value })}
                aria-invalid={!KEY.test(c.key)}
              />
            </label>
            {c.exists != null && (
              <span className="mb-2 rounded-full bg-subtle px-2 py-0.5 text-xs">
                {c.exists ? t('studio.exists') : t('studio.newBadge')}
              </span>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ms-auto"
              aria-label={`Remove ${c.label_en}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-start text-xs text-muted">
                <tr>
                  <th className="w-8 p-1" aria-label="Include" />
                  <th className="p-1 text-start">{t('studio.label')}</th>
                  <th className="p-1 text-start">{t('studio.key')}</th>
                  <th className="p-1 text-start">{t('studio.feedType')}</th>
                  <th className="p-1 text-start">{t('studio.discipline')}</th>
                  <th className="p-1 text-start">{t('studio.countrySensitive')}</th>
                </tr>
              </thead>
              <tbody>
                {c.topics.map((tp, k) => (
                  <tr key={k} className={tp.include ? '' : 'opacity-50'}>
                    <td className="p-1">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-700"
                        checked={tp.include}
                        aria-label={tp.label_en}
                        onChange={(e) => setTopic(i, k, { include: e.target.checked })}
                      />
                    </td>
                    <td className="p-1">
                      <input
                        className={`${inputCls} min-w-40`}
                        value={tp.label_en}
                        aria-label={t('studio.label')}
                        onChange={(e) => setTopic(i, k, { label_en: e.target.value })}
                      />
                      {tp.exists && <span className="ms-1 text-xs text-muted">{t('studio.exists')}</span>}
                    </td>
                    <td className="p-1">
                      <input
                        className={`${inputCls} min-w-36 font-mono ${KEY.test(tp.topic_key) ? '' : 'border-red-600'}`}
                        value={tp.topic_key}
                        aria-label={t('studio.key')}
                        aria-invalid={!KEY.test(tp.topic_key)}
                        onChange={(e) => setTopic(i, k, { topic_key: e.target.value })}
                      />
                    </td>
                    <td className="p-1">
                      <select
                        className={inputCls}
                        value={tp.feed_type}
                        aria-label={t('studio.feedType')}
                        onChange={(e) => setTopic(i, k, { feed_type: e.target.value })}
                      >
                        {FEED_TYPES.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1">
                      <select
                        className={inputCls}
                        value={tp.discipline}
                        aria-label={t('studio.discipline')}
                        onChange={(e) => setTopic(i, k, { discipline: e.target.value })}
                      >
                        {DISCIPLINES.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                      {SENSITIVE.includes(tp.discipline) && (
                        <span className="ms-1 text-xs text-amber-800 dark:text-amber-200">review</span>
                      )}
                    </td>
                    <td className="p-1 text-center">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-700"
                        checked={tp.country_sensitive}
                        aria-label={t('studio.countrySensitive')}
                        onChange={(e) => setTopic(i, k, { country_sensitive: e.target.checked })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="text-xs text-muted">{t('studio.sensitiveAuto')}</p>
    </div>
  );
}

const valid = (cats) =>
  cats.length > 0 &&
  cats.every(
    (c) =>
      KEY.test(c.key) &&
      c.label_en &&
      c.topics.filter((x) => x.include).every((x) => KEY.test(x.topic_key) && x.label_en),
  );

function ImportResult({ result, onGenerate }) {
  const { t } = useAdminT();
  if (!result) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-50 p-3 text-sm dark:bg-brand-800/30"
    >
      <Check className="size-4" aria-hidden />
      {t('studio.added', {
        cats: result.categoriesCreated,
        topics: result.topicsCreated,
        links: result.linked,
      })}
      {onGenerate && (
        <Button size="sm" className="ms-auto" onClick={() => onGenerate(result.categoryIds)}>
          <Sparkles className="size-4" aria-hidden /> {t('studio.generateFor')}
        </Button>
      )}
    </div>
  );
}

function CopyButton({ text }) {
  const { t } = useAdminT();
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() =>
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{' '}
      {done ? t('studio.copied') : t('studio.copy')}
    </Button>
  );
}

function SuggestionBlock({ suggestions, onGenerate }) {
  const { t } = useAdminT();
  const [cats, setCats] = useState(() =>
    suggestions.map((c) => ({
      ...categoryOf(c),
      exists: c.exists,
      topics: c.topics.map((x) => ({ ...topicOf(x), exists: x.exists })),
    })),
  );
  const imp = useImport();
  return (
    <div className="mt-2 space-y-2">
      <CatalogEditor value={cats} onChange={setCats} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => imp.mutate(cats)} loading={imp.isPending} disabled={!valid(cats)}>
          <Plus className="size-4" aria-hidden /> {t('studio.addSelected')}
        </Button>
        <CopyButton text={catalogToText(cats)} />
      </div>
      <ErrorText error={imp.error} />
      <ImportResult result={imp.data} onGenerate={onGenerate} />
    </div>
  );
}

/** Chat with Gemini about new subjects; proposals come back as editable category/topic cards. */
export function Assistant({ onGenerate }) {
  const { t } = useAdminT();
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const end = useRef(null);
  const send = useMutation({
    mutationFn: (history) =>
      adminApi.studioChat(
        history.slice(-16).map((m) => ({
          role: m.role,
          // Keep earlier proposals in context so Gemini does not repeat them.
          text: m.suggestions?.length
            ? `${m.text}\n(proposed: ${m.suggestions.map((c) => `${c.key}[${c.topics.map((x) => x.topic_key).join(',')}]`).join('; ')})`.slice(
                0,
                4000,
              )
            : m.text,
        })),
      ),
    onSuccess: (r) =>
      setMessages((m) => [...m, { role: 'assistant', text: r.reply, suggestions: r.suggestions }]),
  });
  // Braces: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [messages.length, send.isPending]);
  const submit = (e) => {
    e.preventDefault();
    const v = text.trim();
    if (!v || send.isPending) return;
    const next = [...messages, { role: 'admin', text: v }];
    setMessages(next);
    setText('');
    send.mutate(next);
  };
  return (
    <Panel
      title={t('studio.tabs.assistant')}
      description={t('studio.assistantIntro')}
      actions={
        messages.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => setMessages([])}>
            {t('studio.newChat')}
          </Button>
        )
      }
    >
      <div className="space-y-3">
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'admin' ? 'flex justify-end' : ''}>
            <div
              className={`max-w-full rounded-2xl px-3 py-2 text-sm ${
                m.role === 'admin' ? 'bg-brand-700 text-white sm:max-w-[75%]' : 'w-full bg-subtle'
              }`}
            >
              <p className="whitespace-pre-wrap">{m.text}</p>
              {m.role === 'assistant' && (
                <div className="mt-1">
                  <CopyButton
                    text={[m.text, m.suggestions?.length ? catalogToText(m.suggestions) : '']
                      .filter(Boolean)
                      .join('\n\n')}
                  />
                </div>
              )}
              {m.suggestions?.length > 0 && (
                <SuggestionBlock suggestions={m.suggestions} onGenerate={onGenerate} />
              )}
            </div>
          </div>
        ))}
        {send.isPending && (
          <p className="text-sm text-muted" role="status">
            {t('studio.thinking')}
          </p>
        )}
        <ErrorText error={send.error} />
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="mt-3 flex items-end gap-2">
        <textarea
          className={`${inputCls} min-h-20 flex-1 py-2`}
          value={text}
          maxLength={4000}
          placeholder={t('studio.placeholder')}
          aria-label={t('studio.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e);
          }}
        />
        <Button type="submit" loading={send.isPending} disabled={!text.trim()}>
          {t('studio.send')}
        </Button>
      </form>
      <p className="mt-1 text-xs text-muted">{t('studio.chatPrivacy')}</p>
    </Panel>
  );
}

/** Paste a list (from the assistant or anywhere), check it, edit it, import it. */
export function PasteImport({ onGenerate }) {
  const { t } = useAdminT();
  const [text, setText] = useState('');
  const [cats, setCats] = useState(null);
  const imp = useImport(() => setCats(null));
  const topics = (cats ?? []).reduce((n, c) => n + c.topics.length, 0);
  return (
    <Panel title={t('studio.tabs.import')} description={t('studio.importIntro')}>
      <textarea
        className={`${inputCls} min-h-48 py-2 font-mono`}
        value={text}
        aria-label={t('studio.tabs.import')}
        placeholder={
          'Category: Vehicle care\n- Tyre safety | safety | weakness\n- Engine oil basics | skills'
        }
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-2">
        <Button variant="secondary" onClick={() => setCats(parseCatalog(text))} disabled={!text.trim()}>
          {t('studio.parse')}
        </Button>
      </div>
      {cats && (
        <div className="mt-4 space-y-3">
          <p className="text-sm" role="status">
            {t('studio.parsed', { cats: cats.length, topics })}
          </p>
          <CatalogEditor value={cats} onChange={setCats} />
          <Button onClick={() => imp.mutate(cats)} loading={imp.isPending} disabled={!valid(cats)}>
            {t('studio.import')}
          </Button>
        </div>
      )}
      <ErrorText error={imp.error} />
      <div className="mt-3">
        <ImportResult result={imp.data} onGenerate={onGenerate} />
      </div>
    </Panel>
  );
}
