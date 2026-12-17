// Fixed Jyotisha tables. Only keys live here; the names in each language are in the client i18n files (stars.*).

export const RASHIS = [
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

export const NAKSHATRAS = [
  'ashwini',
  'bharani',
  'krittika',
  'rohini',
  'mrigashira',
  'ardra',
  'punarvasu',
  'pushya',
  'ashlesha',
  'magha',
  'purva_phalguni',
  'uttara_phalguni',
  'hasta',
  'chitra',
  'swati',
  'vishakha',
  'anuradha',
  'jyeshtha',
  'mula',
  'purva_ashadha',
  'uttara_ashadha',
  'shravana',
  'dhanishta',
  'shatabhisha',
  'purva_bhadrapada',
  'uttara_bhadrapada',
  'revati',
];

export const YOGAS = [
  'vishkambha',
  'priti',
  'ayushman',
  'saubhagya',
  'shobhana',
  'atiganda',
  'sukarma',
  'dhriti',
  'shula',
  'ganda',
  'vriddhi',
  'dhruva',
  'vyaghata',
  'harshana',
  'vajra',
  'siddhi',
  'vyatipata',
  'variyan',
  'parigha',
  'shiva',
  'siddha',
  'sadhya',
  'shubha',
  'shukla',
  'brahma',
  'indra',
  'vaidhriti',
];

/** The 7 movable karanas repeat 8 times; 4 fixed ones sit at the ends of the lunar month. */
export const MOVABLE_KARANAS = ['bava', 'balava', 'kaulava', 'taitila', 'gara', 'vanija', 'vishti'];

/** Karana for half-tithi number k (0..59, counted from the new moon). */
export function karanaKey(k) {
  if (k === 0) return 'kimstughna';
  if (k === 57) return 'shakuni';
  if (k === 58) return 'chatushpada';
  if (k === 59) return 'naga';
  return MOVABLE_KARANAS[(k - 1) % 7];
}

/** Gana per nakshatra: d = deva, m = manushya, r = rakshasa (9 each). */
const GANA = 'dmrmdmddrrmmdrdrdrrmmdrrmmd';
export const ganaKey = (nak) => ({ d: 'deva', m: 'manushya', r: 'rakshasa' })[GANA[nak]];

/** Nadi per nakshatra: Adi, Madhya, Antya in the zig-zag order 1-2-3-3-2-1. */
const NADI = ['adi', 'madhya', 'antya', 'antya', 'madhya', 'adi'];
export const nadiKey = (nak) => NADI[nak % 6];

/** Weekdays from Sunday (JavaScript getUTCDay order). */
export const VARAS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Vimshottari dasha: lords in order from Ashwini, with their years (120 in all). */
export const DASHA_LORDS = ['ketu', 'venus', 'sun', 'moon', 'mars', 'rahu', 'jupiter', 'saturn', 'mercury'];
export const DASHA_YEARS = {
  ketu: 7,
  venus: 20,
  sun: 6,
  moon: 10,
  mars: 7,
  rahu: 18,
  jupiter: 16,
  saturn: 19,
  mercury: 17,
};
