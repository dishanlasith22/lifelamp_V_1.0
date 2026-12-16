import { useState } from 'react';
import { ResourceTable, useOptions } from '../ResourceTable.jsx';
import { Panel, Tabs, inputCls, useAdminT } from '../ui.jsx';
import CatalogArticles from './CatalogArticles.jsx';
import { CategoryPictures } from './FeedMedia.jsx';

export default function Catalog() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('taxonomy');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.catalog')}</h1>
      <Tabs
        label={t('nav.catalog')}
        value={tab}
        onChange={setTab}
        tabs={['taxonomy', 'categories', 'category_topics', 'articles', 'audience_rules'].map((k) => [
          k,
          t(`catalog.${k}`),
        ])}
      />
      {tab === 'articles' ? (
        <CatalogArticles />
      ) : tab === 'category_topics' || tab === 'audience_rules' ? (
        <PerCategory name={tab} title={t(`catalog.${tab}`)} />
      ) : tab === 'categories' ? (
        <>
          <CategoryPictures />
          <ResourceTable key={tab} name={tab} title={t(`catalog.${tab}`)} />
        </>
      ) : (
        <ResourceTable key={tab} name={tab} title={t(`catalog.${tab}`)} />
      )}
    </div>
  );
}

/** Topic lists and audience rules are edited one category at a time. */
function PerCategory({ name, title }) {
  const { t } = useAdminT();
  const cats = useOptions('categories');
  const [cat, setCat] = useState('');
  return (
    <div className="space-y-4">
      <Panel>
        <label className="text-sm font-medium" htmlFor={`cat-${name}`}>
          {t('coverage.category')}
        </label>
        <select
          id={`cat-${name}`}
          className={`${inputCls} mt-1 max-w-sm`}
          value={cat}
          onChange={(e) => setCat(e.target.value)}
        >
          <option value="" />
          {(cats.data ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Panel>
      {cat && <ResourceTable key={`${name}-${cat}`} name={name} title={title} fixed={{ category_id: cat }} />}
    </div>
  );
}
