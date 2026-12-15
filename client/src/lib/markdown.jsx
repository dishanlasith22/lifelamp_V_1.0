// Tiny, safe Markdown subset renderer for article bodies (paragraphs, ### headings, **bold**, *italic*, lists).
// Builds React elements; never uses dangerouslySetInnerHTML.
import { Fragment } from 'react';

function inline(text) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    parts.push(
      tok.startsWith('**') ? (
        <strong key={i++}>{tok.slice(2, -2)}</strong>
      ) : (
        <em key={i++}>{tok.slice(1, -1)}</em>
      ),
    );
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function Markdown({ text }) {
  // A heading line becomes its own block (catalog articles use "###" sub-headings, migration 0016).
  const blocks = String(text ?? '')
    .trim()
    .split(/\n{2,}/)
    .flatMap((b) => b.split(/\n(?=#{1,6}\s)/))
    .flatMap((b) => {
      const m = /^(#{1,6}\s+[^\n]*)\n([\s\S]+)$/.exec(b);
      return m ? [m[1], m[2]] : [b];
    });
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block, bi) => {
        const h = /^#{1,6}\s+(.*)$/.exec(block);
        if (h) {
          return (
            <h3 key={bi} className="pt-1 font-semibold">
              {inline(h[1].replace(/#+\s*$/, ''))}
            </h3>
          );
        }
        const lines = block.split('\n');
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={bi} className="list-disc space-y-1 ps-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
          return (
            <ol key={bi} className="list-decimal space-y-1 ps-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*\d+\.\s+/, ''))}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={bi}>
            {lines.map((l, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
