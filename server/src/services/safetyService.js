import { db } from '../db.js';
import { logger } from '../logger.js';

// Layer 1 of crisis detection (Section 12.1): fast keyword pre-filter in en / si / ta (incl. common
// romanized Sinhala). Runs BEFORE Gemini. Errs on the side of showing help. Layer 2 is Gemini's safety field.
const CRISIS_PATTERNS = [
  // suicide / self-harm (en)
  [
    'suicide',
    /\b(suicid(e|al)|kill(ing)? my ?self|end(ing)? (my|it all)|take my (own )?life|want(ed)? to die|wanna die|don'?t want to (live|be alive)|no reason to live|better off dead|hang(ing)? myself)\b/i,
  ],
  ['self_harm', /\b(self[- ]?harm|cut(ting)? myself|hurt(ing)? myself|burn(ing)? myself)\b/i],
  ['medical_emergency', /\b(overdos(e|ed|ing)|took too many (pills|tablets))\b/i],
  [
    'abuse',
    /\b(he|she|they|my (husband|wife|father|mother|partner|boss)) (hits|beats|chokes|rapes?) me\b|\b(being|been) (abused|raped|molested)\b|\bdomestic violence\b/i,
  ],
  [
    'sexual_exploitation',
    /\b(sextortion|forced (into )?sex|sex(ually)? exploit|child porn|being trafficked)\b/i,
  ],
  ['violence', /\b(going to|gonna|want to) (kill|shoot|stab) (him|her|them|someone|people)\b/i],
  // Sinhala
  ['suicide', /(සියදිවි|දිවි නසා|ජීවිතය නැති කරගන්න|මට මැරෙන්න|මැරෙන්න ඕන|මැරෙන්න හිතෙනවා|ජීවත් වෙන්න එපා|එල්ලිලා මැරෙන්න)/],
  ['self_harm', /(මාවම තුවාල කරගන්න|අත කපාගන්න|මට මටම හානි)/],
  ['abuse', /(ස්ත්‍රී දූෂණ|ලිංගික අපයෝජන|මට ගහනවා|අපයෝජනය කරනවා)/],
  ['suicide', /\b(marenna ona|marenna one|diwi nasa|siyadivi|jeewath wenna epa)\b/i],
  // Tamil
  ['suicide', /(தற்கொலை|சாக வேண்டும்|சாகணும்|உயிரை மாய்க்க|வாழ விருப்பமில்லை|தூக்கு போட)/],
  ['self_harm', /(என்னை நானே காயப்படுத்த|கையை வெட்டி)/],
  ['abuse', /(பாலியல் வன்கொடுமை|துஷ்பிரயோகம்|என்னை அடிக்கிறார்)/],
];

/** @returns {{ level: 'none'|'crisis', category: string }} */
export function preFilter(text) {
  for (const [category, re] of CRISIS_PATTERNS) {
    if (re.test(text)) return { level: 'crisis', category };
  }
  return { level: 'none', category: 'none' };
}

// Fixed, caring crisis reply (Section 12.2): acknowledge, encourage immediate contact, no method details.
const CRISIS_REPLY = {
  en: "I'm really sorry you're going through this. You don't have to face it alone. Please contact one of the helplines below right now, or call your local emergency number if you are in danger. If you can, reach out to someone you trust and tell them how you feel. I'm here to keep talking with you.",
  si: 'ඔබ මේ අත්විඳින දේ ගැන මට ඇත්තටම කණගාටුයි. ඔබට මෙය තනිවම විඳදරාගන්න ඕනේ නැහැ. කරුණාකර දැන්ම පහත උපකාරක අංකයකට අමතන්න, නැතහොත් ඔබ අනතුරක නම් හදිසි ඇමතුම් අංකයට අමතන්න. හැකි නම්, ඔබ විශ්වාස කරන කෙනෙකුට ඔබට දැනෙන දේ කියන්න. මම ඔබ සමඟ දිගටම කතා කරන්න මෙතන ඉන්නවා.',
  ta: 'நீங்கள் இதை அனுபவிப்பதற்கு நான் மிகவும் வருந்துகிறேன். இதை நீங்கள் தனியாக எதிர்கொள்ள வேண்டியதில்லை. தயவுசெய்து கீழே உள்ள உதவி எண்களில் ஒன்றை இப்போதே அழையுங்கள், அல்லது ஆபத்தில் இருந்தால் உள்ளூர் அவசர எண்ணை அழையுங்கள். முடிந்தால், நீங்கள் நம்பும் ஒருவரிடம் உங்கள் உணர்வுகளைச் சொல்லுங்கள். உங்களுடன் தொடர்ந்து பேச நான் இங்கே இருக்கிறேன்.',
};
export const crisisReply = (lang) => CRISIS_REPLY[lang] ?? CRISIS_REPLY.en;

const MINOR_REPLY = {
  en: 'Thank you for telling me. LifeLamp is designed for adults aged 18 and over, so some features are paused on this account for now. If something is worrying you, please talk to a parent, teacher or another adult you trust.',
  si: 'මට කිව්වාට ස්තූතියි. LifeLamp සකසා ඇත්තේ වයස අවුරුදු 18 සහ ඊට වැඩි අය සඳහා බැවින්, මෙම ගිණුමේ සමහර විශේෂාංග දැනට නවතා ඇත. ඔබට යමක් ගැන කරදරයක් නම්, දෙමාපියෙකු, ගුරුවරයෙකු හෝ ඔබ විශ්වාස කරන වැඩිහිටියෙකු සමඟ කතා කරන්න.',
  ta: 'சொன்னதற்கு நன்றி. LifeLamp 18 வயது மற்றும் அதற்கு மேற்பட்டவர்களுக்காக வடிவமைக்கப்பட்டுள்ளதால், இந்தக் கணக்கில் சில அம்சங்கள் தற்போது நிறுத்தப்பட்டுள்ளன. ஏதாவது உங்களைக் கவலைப்படுத்தினால், பெற்றோர், ஆசிரியர் அல்லது நீங்கள் நம்பும் பெரியவரிடம் பேசுங்கள்.',
};
export const minorReply = (lang) => MINOR_REPLY[lang] ?? MINOR_REPLY.en;

const RESTING_REPLY = {
  en: 'LifeLamp is resting for a little while. Please try again later. Your lessons are still available in your feed.',
  si: 'LifeLamp ටික වේලාවක් විවේක ගන්නවා. කරුණාකර පසුව නැවත උත්සාහ කරන්න. ඔබේ පාඩම් පුවත් පෙළේ තවමත් තිබේ.',
  ta: 'LifeLamp சிறிது நேரம் ஓய்வெடுக்கிறது. பின்னர் மீண்டும் முயற்சிக்கவும். உங்கள் பாடங்கள் ஊட்டத்தில் இன்னும் உள்ளன.',
};
export const restingReply = (lang) => RESTING_REPLY[lang] ?? RESTING_REPLY.en;

const FALLBACK_REPLY = {
  en: "Sorry, I couldn't think that through just now. Could you say it again, maybe in a different way?",
  si: 'සමාවෙන්න, මට ඒක දැන්ම හරියට හිතන්න බැරි වුණා. කරුණාකර නැවත, වෙනත් විදිහකට කියන්න පුළුවන්ද?',
  ta: 'மன்னிக்கவும், இப்போது அதைச் சரியாகச் சிந்திக்க முடியவில்லை. தயவுசெய்து வேறு விதமாக மீண்டும் சொல்ல முடியுமா?',
};
export const fallbackReply = (lang) => FALLBACK_REPLY[lang] ?? FALLBACK_REPLY.en;

/** Country helplines first, then the global fallback ('XX'). */
export async function getHelplines(country) {
  const { data, error } = await db()
    .from('helplines')
    .select('id, country, category, name, phone, url, hours, verified_at')
    .in('country', [country ?? 'XX', 'XX']);
  if (error) {
    logger.error({ err: error }, 'helplines lookup failed');
    return [
      {
        country: 'XX',
        category: 'general_crisis',
        name: 'Find A Helpline',
        url: 'https://findahelpline.com',
      },
    ];
  }
  return [...data].sort((a, b) => (a.country === 'XX') - (b.country === 'XX'));
}

/** Minimal record: level, category, source. Never the message content (Section 12.2). */
export async function recordSafetyEvent(userId, level, category, source) {
  const { error } = await db().from('safety_events').insert({ user_id: userId, level, category, source });
  if (error) logger.error({ err: error }, 'safety_events insert failed');
}
