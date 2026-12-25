import {
  Bell,
  Compass,
  Home,
  LayoutGrid,
  Megaphone,
  MessageCircle,
  Route,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';

// Left sidebar (desktop) — Section 2D.
export const SIDEBAR_ITEMS = [
  { to: '/home', icon: Home, label: 'nav.home' },
  { to: '/chat', icon: MessageCircle, label: 'nav.chat' },
  { to: '/plan', icon: Route, label: 'nav.plan' },
  // Shown only when session.features.stars is on (admin switch; staff always).
  { to: '/stars', icon: Sparkles, label: 'nav.stars', feature: 'stars' },
  { to: '/find', icon: Compass, label: 'nav.find' },
  { to: '/reminders', icon: Bell, label: 'nav.reminders' },
  { to: '/wallet', icon: Wallet, label: 'nav.wallet' },
  { to: '/ads', icon: Megaphone, label: 'nav.ads' },
  { to: '/categories', icon: LayoutGrid, label: 'nav.categories' },
  { to: '/privacy', icon: ShieldCheck, label: 'nav.privacy' },
];

// Main tabs: in the top bar on desktop, in a row under it on phones (primary in Pi Browser).
export const TAB_ITEMS = [
  { to: '/home', icon: Home, label: 'nav.home' },
  { to: '/chat', icon: MessageCircle, label: 'nav.chatShort' },
  { to: '/find', icon: Compass, label: 'nav.findShort' },
  { to: '/plan', icon: Route, label: 'nav.plan' },
  { to: '/wallet', icon: Wallet, label: 'nav.wallet' },
];
