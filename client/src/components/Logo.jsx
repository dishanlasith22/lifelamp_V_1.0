import { Link } from 'react-router-dom';

export function LogoMark({ className = 'size-8' }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#0f766e" />
      <path
        d="M32 12c-8.3 0-15 6.5-15 14.6 0 5.3 2.9 9.4 6.4 12.3 1.6 1.3 2.6 3.2 2.6 5.3V46h12v-1.8c0-2.1 1-4 2.6-5.3 3.5-2.9 6.4-7 6.4-12.3C47 18.5 40.3 12 32 12z"
        fill="#fde68a"
      />
      <rect x="25" y="49" width="14" height="4" rx="2" fill="#fde68a" />
    </svg>
  );
}

export function Logo({ to = '/', compact = false }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2 rounded-lg font-bold tracking-tight text-ink"
      aria-label="LifeLamp"
    >
      <LogoMark />
      {!compact && <span className="text-xl">LifeLamp</span>}
    </Link>
  );
}
