// One-off merge of M5 UI strings into en/si/ta (kept in repo for reference).
import { readFileSync, writeFileSync } from 'node:fs';

const S = {
  en: {
    plan: {
      subtitle:
        'Your life story across six dimensions: what you have done, your focus now, and the steps ahead.',
      dimensionsTitle: 'Your growth',
      level: 'Level {{level}}',
      nextLevel: 'Next: {{name}} —',
      maxLevel: 'Top level reached. Keep it up!',
      criteria: {
        lessons_completed: 'lessons {{done}}/{{need}}',
        actions_done: 'actions {{done}}/{{need}}',
        reflections: 'reflections {{done}}/{{need}}',
      },
      filter: 'Filter by dimension',
      all: 'All',
      viewChart: 'Flowchart',
      viewList: 'List',
      columns: { done: 'Done', now: 'Now', next: 'Next steps', horizon: 'Horizon' },
      status: {
        completed: 'Completed',
        active: 'In focus now',
        upcoming: 'Coming up',
        skipped: 'Skipped for now',
        horizon: 'Future horizon',
      },
      tapHint: 'Tap a step to see details and mark your progress.',
      linkedLessons: 'Related lessons',
      lessonDone: 'Lesson completed',
      forYou: 'For you',
      personalizeHint: 'Get this step adapted to your life situation (uses 1 chat message).',
      personalize: 'Make this step mine',
      personalizeError: "Couldn't personalize this step right now. Please try again later.",
      actions: {
        markDone: 'Mark as done',
        start: 'Focus on this now',
        skip: 'Skip for now',
        reopen: 'Reopen',
      },
      noTemplate: 'Your plan is not ready yet',
      noTemplateBody: 'Your plan is built from your age band. Please check your profile.',
      checkProfile: 'Check my profile',
    },
    reflection: {
      title: 'Weekly reflection',
      intro: 'Three short questions. Answer any you like: a sentence is enough.',
      q: {
        language: 'When did you explain something clearly or really listen to someone this week?',
        thinking: 'What is one decision you thought through carefully this week?',
        attitude: 'How did you handle a difficult moment this week?',
        knowledge: 'What is one new thing you learned this week?',
        skills: 'What did you practise or get better at this week?',
        values: 'When did you keep your word or help someone this week?',
      },
      privacy: 'Only you can see your reflections. Please do not include names, phone numbers or addresses.',
      submit: 'Save reflection',
      empty: 'Please answer at least one question.',
      thanks: 'Thank you for reflecting! +{{count}} growth points',
      doneThisWeek: "You've reflected this week. See you next week!",
    },
  },
  si: {
    plan: {
      subtitle: 'මාන හයක් හරහා ඔබේ ජීවන කතාව: ඔබ කළ දේ, දැන් අවධානය, ඉදිරි පියවර.',
      dimensionsTitle: 'ඔබේ වර්ධනය',
      level: 'මට්ටම {{level}}',
      nextLevel: 'ඊළඟට: {{name}} —',
      maxLevel: 'ඉහළම මට්ටමට ළඟා වුණා. දිගටම කරගෙන යන්න!',
      criteria: {
        lessons_completed: 'පාඩම් {{done}}/{{need}}',
        actions_done: 'ක්‍රියා {{done}}/{{need}}',
        reflections: 'මෙනෙහි කිරීම් {{done}}/{{need}}',
      },
      filter: 'මානය අනුව පෙරන්න',
      all: 'සියල්ල',
      viewChart: 'ගැලීම් සටහන',
      viewList: 'ලැයිස්තුව',
      columns: { done: 'කළා', now: 'දැන්', next: 'ඊළඟ පියවර', horizon: 'අනාගත ක්ෂිතිජය' },
      status: {
        completed: 'සම්පූර්ණයි',
        active: 'දැන් අවධානයේ',
        upcoming: 'ඉදිරියට',
        skipped: 'දැනට මඟ හැරියා',
        horizon: 'අනාගත ක්ෂිතිජය',
      },
      tapHint: 'විස්තර බැලීමට සහ ප්‍රගතිය සටහන් කිරීමට පියවරක් මත තට්ටු කරන්න.',
      linkedLessons: 'අදාළ පාඩම්',
      lessonDone: 'පාඩම සම්පූර්ණයි',
      forYou: 'ඔබ වෙනුවෙන්',
      personalizeHint: 'මෙම පියවර ඔබේ ජීවන තත්ත්වයට ගැළපෙන ලෙස සකසා ගන්න (chat පණිවිඩ 1ක් වැය වේ).',
      personalize: 'මෙම පියවර මට ගළපන්න',
      personalizeError: 'දැන් මෙම පියවර සකසන්න බැරි වුණා. කරුණාකර පසුව උත්සාහ කරන්න.',
      actions: {
        markDone: 'කළා ලෙස සලකුණු කරන්න',
        start: 'දැන් මෙයට අවධානය',
        skip: 'දැනට මඟ හරින්න',
        reopen: 'නැවත විවෘත කරන්න',
      },
      noTemplate: 'ඔබේ සැලැස්ම තවම සූදානම් නැහැ',
      noTemplateBody: 'ඔබේ සැලැස්ම සකසන්නේ ඔබේ වයස් කාණ්ඩය අනුවයි. කරුණාකර ඔබේ පැතිකඩ පරීක්ෂා කරන්න.',
      checkProfile: 'මගේ පැතිකඩ බලන්න',
    },
    reflection: {
      title: 'සතිපතා මෙනෙහි කිරීම',
      intro: 'කෙටි ප්‍රශ්න තුනක්. කැමති ඒවාට පිළිතුරු දෙන්න: වාක්‍යයක් ප්‍රමාණවත්.',
      q: {
        language: 'මේ සතියේ ඔබ යමක් පැහැදිලිව විස්තර කළේ හෝ කෙනෙකුට හොඳින් සවන් දුන්නේ කවදාද?',
        thinking: 'මේ සතියේ ඔබ හොඳින් සිතා බලා ගත් එක් තීරණයක් මොකක්ද?',
        attitude: 'මේ සතියේ අමාරු මොහොතක් ඔබ හැසිරවූයේ කොහොමද?',
        knowledge: 'මේ සතියේ ඔබ ඉගෙන ගත් එක් අලුත් දෙයක් මොකක්ද?',
        skills: 'මේ සතියේ ඔබ පුහුණු වූයේ හෝ දියුණු වූයේ කුමකින්ද?',
        values: 'මේ සතියේ ඔබ දුන් වචනය රැක්කේ හෝ කෙනෙකුට උදව් කළේ කවදාද?',
      },
      privacy: 'ඔබේ මෙනෙහි කිරීම් බලන්න පුළුවන් ඔබට පමණයි. කරුණාකර නම්, දුරකථන අංක හෝ ලිපින ඇතුළත් කරන්න එපා.',
      submit: 'සුරකින්න',
      empty: 'කරුණාකර අවම වශයෙන් එක් ප්‍රශ්නයකට පිළිතුරු දෙන්න.',
      thanks: 'මෙනෙහි කළාට ස්තූතියි! වර්ධන ලකුණු +{{count}}',
      doneThisWeek: 'ඔබ මේ සතියේ මෙනෙහි කළා. ලබන සතියේ හමුවෙමු!',
    },
  },
  ta: {
    plan: {
      subtitle: 'ஆறு பரிமாணங்களில் உங்கள் வாழ்க்கைக் கதை: செய்தவை, இப்போதைய கவனம், அடுத்த படிகள்.',
      dimensionsTitle: 'உங்கள் வளர்ச்சி',
      level: 'நிலை {{level}}',
      nextLevel: 'அடுத்து: {{name}} —',
      maxLevel: 'உயர் நிலையை அடைந்துவிட்டீர்கள். தொடருங்கள்!',
      criteria: {
        lessons_completed: 'பாடங்கள் {{done}}/{{need}}',
        actions_done: 'செயல்கள் {{done}}/{{need}}',
        reflections: 'சிந்தனைகள் {{done}}/{{need}}',
      },
      filter: 'பரிமாணத்தின்படி வடிகட்டு',
      all: 'அனைத்தும்',
      viewChart: 'ஓட்ட வரைபடம்',
      viewList: 'பட்டியல்',
      columns: { done: 'முடிந்தவை', now: 'இப்போது', next: 'அடுத்த படிகள்', horizon: 'எதிர்காலம்' },
      status: {
        completed: 'முடிந்தது',
        active: 'இப்போது கவனத்தில்',
        upcoming: 'வரவிருக்கிறது',
        skipped: 'தற்போது தவிர்க்கப்பட்டது',
        horizon: 'எதிர்கால இலக்கு',
      },
      tapHint: 'விவரங்களைப் பார்க்கவும் முன்னேற்றத்தைக் குறிக்கவும் ஒரு படியைத் தட்டவும்.',
      linkedLessons: 'தொடர்புடைய பாடங்கள்',
      lessonDone: 'பாடம் முடிந்தது',
      forYou: 'உங்களுக்காக',
      personalizeHint: 'இந்தப் படியை உங்கள் வாழ்க்கைச் சூழலுக்கு ஏற்ப மாற்றுங்கள் (1 அரட்டைச் செய்தி பயன்படும்).',
      personalize: 'இந்தப் படியை எனக்கு ஏற்றதாக்கு',
      personalizeError: 'இப்போது இந்தப் படியைத் தனிப்பயனாக்க முடியவில்லை. பின்னர் முயற்சிக்கவும்.',
      actions: {
        markDone: 'முடிந்ததாகக் குறி',
        start: 'இப்போது இதில் கவனம்',
        skip: 'தற்போது தவிர்',
        reopen: 'மீண்டும் திற',
      },
      noTemplate: 'உங்கள் திட்டம் இன்னும் தயாராகவில்லை',
      noTemplateBody: 'உங்கள் திட்டம் உங்கள் வயதுக் குழுவிலிருந்து உருவாக்கப்படுகிறது. உங்கள் சுயவிவரத்தைச் சரிபார்க்கவும்.',
      checkProfile: 'என் சுயவிவரத்தைப் பார்',
    },
    reflection: {
      title: 'வாராந்திரச் சிந்தனை',
      intro: 'மூன்று சிறிய கேள்விகள். விரும்பியவற்றுக்குப் பதிலளியுங்கள்: ஒரு வாக்கியம் போதும்.',
      q: {
        language: 'இந்த வாரம் எப்போது எதையாவது தெளிவாக விளக்கினீர்கள் அல்லது ஒருவரை உண்மையாகக் கேட்டீர்கள்?',
        thinking: 'இந்த வாரம் கவனமாகச் சிந்தித்து எடுத்த ஒரு முடிவு என்ன?',
        attitude: 'இந்த வாரம் ஒரு கடினமான தருணத்தை எப்படிக் கையாண்டீர்கள்?',
        knowledge: 'இந்த வாரம் கற்ற ஒரு புதிய விஷயம் என்ன?',
        skills: 'இந்த வாரம் எதைப் பயிற்சி செய்தீர்கள் அல்லது எதில் முன்னேறினீர்கள்?',
        values: 'இந்த வாரம் எப்போது வாக்கைக் காப்பாற்றினீர்கள் அல்லது ஒருவருக்கு உதவினீர்கள்?',
      },
      privacy:
        'உங்கள் சிந்தனைகளை நீங்கள் மட்டுமே பார்க்க முடியும். பெயர்கள், தொலைபேசி எண்கள் அல்லது முகவரிகளைச் சேர்க்க வேண்டாம்.',
      submit: 'சேமி',
      empty: 'குறைந்தது ஒரு கேள்விக்காவது பதிலளிக்கவும்.',
      thanks: 'சிந்தித்ததற்கு நன்றி! +{{count}} வளர்ச்சிப் புள்ளிகள்',
      doneThisWeek: 'இந்த வாரம் சிந்தித்துவிட்டீர்கள். அடுத்த வாரம் சந்திப்போம்!',
    },
  },
};

const merge = (a, b) => {
  for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === 'object' ? merge(a[k] ?? {}, v) : v;
  return a;
};
for (const [lang, strings] of Object.entries(S)) {
  const file = new URL(`../src/i18n/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(merge(json, strings), null, 2) + '\n');
}
console.log('merged');
