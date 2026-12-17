import { useTranslation } from 'react-i18next';

// Sri Lankan janma kendraya: a 3 × 3 square; the middle box holds the lagna, the 4 corner boxes are cut
// corner to corner into 2 houses each, so there are 12 houses around the middle. House 1 is the top-middle box,
// counted anticlockwise. The sign number (1 = Mesha) is written small in each house. 300 × 300 units.
const HOUSES = [
  {
    pts: [
      [100, 0],
      [200, 0],
      [200, 100],
      [100, 100],
    ],
    num: [108, 14],
    anchor: 'start',
  }, // 1
  {
    pts: [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    num: [92, 14],
    anchor: 'end',
  }, // 2
  {
    pts: [
      [0, 0],
      [100, 100],
      [0, 100],
    ],
    num: [6, 94],
    anchor: 'start',
  }, // 3
  {
    pts: [
      [0, 100],
      [100, 100],
      [100, 200],
      [0, 200],
    ],
    num: [6, 114],
    anchor: 'start',
  }, // 4
  {
    pts: [
      [0, 200],
      [100, 200],
      [0, 300],
    ],
    num: [6, 214],
    anchor: 'start',
  }, // 5
  {
    pts: [
      [0, 300],
      [100, 200],
      [100, 300],
    ],
    num: [92, 294],
    anchor: 'end',
  }, // 6
  {
    pts: [
      [100, 200],
      [200, 200],
      [200, 300],
      [100, 300],
    ],
    num: [108, 294],
    anchor: 'start',
  }, // 7
  {
    pts: [
      [200, 200],
      [300, 300],
      [200, 300],
    ],
    num: [208, 294],
    anchor: 'start',
  }, // 8
  {
    pts: [
      [200, 200],
      [300, 200],
      [300, 300],
    ],
    num: [294, 214],
    anchor: 'end',
  }, // 9
  {
    pts: [
      [200, 100],
      [300, 100],
      [300, 200],
      [200, 200],
    ],
    num: [294, 114],
    anchor: 'end',
  }, // 10
  {
    pts: [
      [200, 100],
      [300, 0],
      [300, 100],
    ],
    num: [294, 94],
    anchor: 'end',
  }, // 11
  {
    pts: [
      [200, 0],
      [300, 0],
      [200, 100],
    ],
    num: [208, 14],
    anchor: 'start',
  }, // 12
];
const centroid = (pts) => [
  pts.reduce((s, p) => s + p[0], 0) / pts.length,
  pts.reduce((s, p) => s + p[1], 0) / pts.length,
];
const LINE = 'stroke-brand-700 dark:stroke-brand-200';

/**
 * @param {object} props
 * @param {string} props.title chart name (shown above)
 * @param {string} props.centerLabel e.g. "ලග්නය" (written in the middle box, with the sign under it)
 * @param {number} props.firstSign sign index (0-11) of house 1
 * @param {Array<{key:string, sign:number, retro?:boolean}>} props.items grahas with their sign
 */
export function RashiChart({ title, centerLabel, firstSign, items }) {
  const { t } = useTranslation();
  const houses = HOUSES.map((h, i) => {
    const sign = (firstSign + i) % 12;
    return { ...h, sign, items: items.filter((x) => x.sign === sign) };
  });
  const short = (x) =>
    `${t(`stars.grahaShort.${x.key}`)}${x.retro ? `(${t('stars.chart.retroShort')})` : ''}`;
  const signName = t(`stars.rashi.${SIGN_KEYS[firstSign]}`);
  return (
    <figure className="m-0 w-full max-w-[360px]">
      <figcaption className="mb-2 text-sm font-semibold">{title}</figcaption>
      <svg
        viewBox="-2 -2 304 304"
        className="aspect-square w-full text-ink"
        role="img"
        aria-label={t('stars.chart.chartLabel', { name: title })}
      >
        <rect x="0" y="0" width="300" height="300" className={`fill-card ${LINE}`} strokeWidth="2.5" />
        {houses.map(({ pts }, i) => (
          <polygon
            key={i}
            points={pts.map((p) => p.join(',')).join(' ')}
            className={`fill-transparent ${LINE}`}
            strokeWidth="1.2"
          />
        ))}
        {/* The middle box: the lagna. */}
        <rect x="100" y="100" width="100" height="100" className={`fill-gold/30 ${LINE}`} strokeWidth="1.5" />
        <text x="150" y="143" textAnchor="middle" fontSize="13" className="fill-current font-bold">
          {centerLabel}
        </text>
        <text x="150" y="163" textAnchor="middle" fontSize="13" className="fill-accent font-bold">
          {signName}
        </text>

        {houses.map(({ pts, num, anchor, sign, items: here }, i) => {
          const [cx, cy] = centroid(pts);
          const box = pts.length === 4;
          const lines = here.map(short);
          const crowded = lines.length > (box ? 4 : 3);
          const lineH = crowded ? 10 : box ? 16 : 12;
          const top = cy - ((lines.length - 1) * lineH) / 2;
          return (
            <g key={`t${i}`}>
              <text x={num[0]} y={num[1]} textAnchor={anchor} fontSize="10" className="fill-muted">
                {sign + 1}
              </text>
              {lines.map((txt, j) => (
                <text
                  key={j}
                  x={cx}
                  y={top + j * lineH + 4}
                  textAnchor="middle"
                  fontSize={crowded ? 9 : box ? 14 : 11}
                  className="fill-current font-semibold"
                >
                  {txt}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
      {/* The same content as text for screen readers. */}
      <ul className="sr-only">
        <li>
          {centerLabel}: {signName}
        </li>
        {houses.map(({ sign, items: here }, i) => (
          <li key={i}>
            {t('stars.chart.houseLabel', {
              house: i + 1,
              sign: t(`stars.rashi.${SIGN_KEYS[sign]}`),
              planets: here.length
                ? here.map((x) => t(`stars.graha.${x.key}`)).join(', ')
                : t('stars.chart.empty'),
            })}
          </li>
        ))}
      </ul>
    </figure>
  );
}

export const SIGN_KEYS = [
  'mesha',
  'vrishabha',
  'mithuna',
  'kataka',
  'simha',
  'kanya',
  'tula',
  'vrischika',
  'dhanu',
  'makara',
  'kumbha',
  'meena',
];
