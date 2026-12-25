import { Link } from 'react-router-dom';

/**
 * The logo icon: the brand image (public/logo/logo.jpg; small copies logo-64/128/256.png made from it),
 * a white rounded square with a navy and a gold "l", clipped to radius 12 at 40px.
 */
export function LogoMark({ size = 40, className = '' }) {
  return (
    <img
      src={size > 64 ? '/logo/logo-256.png' : '/logo/logo-128.png'}
      srcSet={size > 64 ? undefined : '/logo/logo-64.png 1x, /logo/logo-128.png 2x, /logo/logo-256.png 4x'}
      width={size}
      height={size}
      alt=""
      aria-hidden
      decoding="async"
      className={`shrink-0 bg-white object-cover ${className}`}
      style={{ width: size, height: size, borderRadius: (12 * size) / 40 }}
    />
  );
}

/**
 * "lifelamp" wordmark: lowercase, one word, Poppins 700. On the navy header (onDark) "life" is soft
 * navy-white and "lamp" gold; on light backgrounds "life" is navy and "lamp" amber (gold in dark mode).
 */
export function Wordmark({ onDark = false, className = '' }) {
  const life = onDark ? 'text-navy-soft' : 'text-navy dark:text-navy-soft';
  const lamp = onDark ? 'text-gold' : 'text-accent dark:text-gold';
  return (
    <span className={`wordmark text-[22px] sm:text-[26px] ${className}`} dir="ltr">
      <span className={life}>life</span>
      <span className={lamp}>lamp</span>
    </span>
  );
}

export function Logo({
  to = '/',
  compact = false,
  onDark = false,
  wordmarkClassName = 'max-[359px]:hidden',
}) {
  return (
    <Link to={to} className="flex shrink-0 items-center gap-2 rounded-lg" aria-label="LifeLamp">
      {/* The navy header is lower on phones: a 32px icon and a smaller wordmark there. */}
      <LogoMark className={onDark ? 'max-sm:size-8! max-sm:rounded-[10px]!' : ''} />
      {/* On narrow phones only the icon is shown (signed in: under 360px; visitors: under 640px), so the
          buttons next to it fit. */}
      {!compact && (
        <Wordmark onDark={onDark} className={`${onDark ? 'max-sm:text-[19px]' : ''} ${wordmarkClassName}`} />
      )}
    </Link>
  );
}
