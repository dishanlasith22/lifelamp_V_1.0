// Curated icon map: category/role icons come from the DB as lucide names. Importing only these
// keeps the bundle small (the full lucide set is several hundred KB). Unknown names → Sparkles.
import {
  Armchair, Baby, Brain, Briefcase, CalendarCheck, Car, ChefHat, Cog, Cpu, Dumbbell, GraduationCap, Globe2,
  HeartHandshake, HeartPulse, Home, Leaf, MessageSquareText, Palette, Plane, Rocket, Scale, ShieldPlus, Sparkles,
  Sprout, Stethoscope, Telescope, Users, Wallet, Wrench,
} from 'lucide-react';

const ICONS = {
  Armchair, Baby, Brain, Briefcase, CalendarCheck, Car, ChefHat, Cog, Cpu, Dumbbell, GraduationCap, Globe2,
  HeartHandshake, HeartPulse, Home, Leaf, MessageSquareText, Palette, Plane, Rocket, Scale, ShieldPlus, Sparkles,
  Sprout, Stethoscope, Telescope, Users, Wallet, Wrench,
};

export function Icon({ name, ...props }) {
  const C = ICONS[name] ?? Sparkles;
  return <C aria-hidden {...props} />;
}
