// Tiny, safe Markdown subset renderer for article bodies (paragraphs, ### headings, **bold**, *italic*, lists;
// emoji list items use the emoji as their marker).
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

const UL = /^\s*[-*•]\s+/;
const OL = /^\s*\d+[.)]\s+/;
// A list item that starts with an emoji (e.g. "- 🔥 ...") uses the emoji as its marker, so no extra bullet is drawn.
const EMOJI_START = /^\s*(\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3)/u;
const lineKind = (l) => (UL.test(l) ? 'ul' : OL.test(l) ? 'ol' : 'p');

/** Split a block into runs of list lines and text lines (a list may follow a sentence without a blank line). */
function runs(block) {
  const out = [];
  for (const l of block.split('\n')) {
    const kind = lineKind(l);
    const prev = out[out.length - 1];
    if (prev && prev.kind === kind) prev.lines.push(l);
    else out.push({ kind, lines: [l] });
  }
  return out;
}

function List({ kind, lines }) {
  const strip = kind === 'ul' ? UL : OL;
  const items = lines.map((l) => l.replace(strip, ''));
  const emoji = items.every((t) => EMOJI_START.test(t));
  const Tag = kind === 'ul' ? 'ul' : 'ol';
  const cls = emoji
    ? 'list-none space-y-1.5'
    : `${kind === 'ul' ? 'list-disc' : 'list-decimal'} space-y-1 ps-5`;
  return (
    <Tag className={cls}>
      {items.map((t, i) => (
        <li key={i}>{inline(t)}</li>
      ))}
    </Tag>
  );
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
        return (
          <Fragment key={bi}>
            {runs(block).map((r, ri) =>
              r.kind === 'p' ? (
                <p key={ri}>
                  {r.lines.map((l, li) => (
                    <Fragment key={li}>
                      {li > 0 && <br />}
                      {inline(l)}
                    </Fragment>
                  ))}
                </p>
              ) : (
                <List key={ri} kind={r.kind} lines={r.lines} />
              ),
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
