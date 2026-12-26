// About, privacy, terms, tokens policy and contact texts (client/src/legal/<lang>.json, en = source).
// Each language is its own chunk, loaded only when one of these pages opens.
const loaders = Object.fromEntries(
  Object.entries(import.meta.glob('../legal/*.json', { import: 'default' })).map(([path, load]) => [
    path.match(/([\w-]+)\.json$/)[1],
    load,
  ]),
);

/** The texts in `lang`, or English when there is no translation. Returns { lang, doc }. */
export async function loadLegal(lang) {
  const used = loaders[lang] ? lang : 'en';
  return { lang: used, doc: await loaders[used]() };
}
