const raw = import.meta.glob('../legal/*.json', { eager: true, import: 'default' });
const docs = Object.fromEntries(
  Object.entries(raw).map(([path, json]) => [path.match(/([\w-]+)\.json$/)[1], json]),
);
/** The structure without the texts: same pages, sections and number of points. */
const shape = (v) =>
  typeof v === 'string'
    ? v.trim()
      ? 'text'
      : 'EMPTY'
    : Array.isArray(v)
      ? v.map(shape)
      : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));

describe('policy pages', () => {
  it('exist in all 20 languages with every section of the English text and the same date', () => {
    expect(Object.keys(docs)).toHaveLength(20);
    for (const [lang, doc] of Object.entries(docs)) {
      expect(shape(doc), lang).toEqual(shape(docs.en));
      expect(doc.updated, lang).toBe(docs.en.updated);
      expect(doc.ui.updatedOn, lang).toContain('{{date}}');
    }
  });
});
