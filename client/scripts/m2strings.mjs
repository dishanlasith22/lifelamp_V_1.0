// One-off merge of M2 UI strings into en/si/ta (kept in repo for reference).
import { readFileSync, writeFileSync } from 'node:fs';

const S = {
  en: {
    chat: {
      title: 'Chat with LifeLamp',
      placeholder: 'Type your message…',
      send: 'Send',
      auto: 'Auto',
      roleLabel: 'Who should answer?',
      empty: 'Hi! What is on your mind today? You can ask me anything, in your own language.',
      thinking: 'LifeLamp is thinking…',
      disclaimer: 'LifeLamp is an AI. It gives general guidance, not medical, legal or financial advice.',
      freeLeft: '{{count}} free messages left this week',
      learned: 'Noted: {{topic}}',
      outOfFree: "You've used this week's free messages and don't have enough points.",
      topUp: 'Top up with Pi',
      clear: 'Clear chat',
      clearConfirm: 'Delete this conversation? What LifeLamp learned stays until you delete it in Privacy.',
      error: "Your message wasn't sent. Please try again.",
      startVoice: 'Speak your message',
      stopVoice: 'Stop recording',
      listening: 'Listening…',
      voiceError: "Couldn't hear that. Please try again or type.",
      saveReminder: 'Save reminder?',
      reminderSaved: 'Reminder saved',
      findNearMe: 'Find this near me?',
      addCategory: 'Want to add {{category}}?',
      addCategoryFree: '{{count}} free slot left',
      addCategoryPaid: 'Add it for {{cost}} points/week',
      add: 'Add',
      dismiss: 'Not now'
    },
    crisis: {
      title: 'You are not alone',
      body: 'If you are in danger, call your local emergency number now. These services can help right away:',
      trusted: 'Talk to someone you trust now: a family member, a friend or a neighbour.',
      call: 'Call {{number}}',
      directory: 'Find a helpline in your country',
      unverified: 'Numbers are being verified. If one does not work, call your local emergency number.'
    },
    reminders: {
      title: 'Reminders',
      add: 'Add reminder',
      text: 'What should I remind you about?',
      date: 'Date',
      time: 'Time',
      repeat: 'Repeat',
      repeats: { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' },
      save: 'Save',
      empty: 'No reminders yet. Add one here, or ask LifeLamp in chat to remind you.',
      upcoming: 'Upcoming',
      done: 'Done',
      markDone: 'Mark done',
      snooze: 'Snooze 1 hour',
      delete: 'Delete',
      today: 'Today',
      fromChat: 'From chat',
      overdue: 'Due'
    },
    bell: {
      title: 'Notifications',
      empty: 'No notifications yet.',
      reminderDue: 'Reminder: {{text}}',
      markAllRead: 'Mark all as read'
    },
    privacy: {
      title: 'What LifeLamp knows about me',
      intro: 'From your chats, LifeLamp notes topics to pick lessons for you. Only you can see this list. You can mute or delete anything.',
      autoTagging: 'Learn from my chats',
      autoTaggingHelp: 'When off, LifeLamp will not note new topics from your chats.',
      empty: 'Nothing noted yet.',
      signals: { weakness: 'Working on', interest: 'Interested in', goal: 'Goal' },
      strength: 'mentioned {{count}} times',
      mute: "Don't track",
      unmute: 'Track again',
      muted: 'Not tracked',
      delete: 'Delete',
      chatRetention: 'Chat messages are deleted automatically after 30 days.'
    },
    rail: { todayEmpty: 'Nothing due today.' }
  },
  si: {
    chat: {
      title: 'LifeLamp සමඟ කතා කරන්න',
      placeholder: 'ඔබේ පණිවිඩය ටයිප් කරන්න…',
      send: 'යවන්න',
      auto: 'ස්වයංක්‍රීය',
      roleLabel: 'කවුද පිළිතුරු දිය යුත්තේ?',
      empty: 'ආයුබෝවන්! අද ඔබේ හිතේ මොනවද තියෙන්නේ? ඔබේම භාෂාවෙන් ඕනෑම දෙයක් අහන්න.',
      thinking: 'LifeLamp සිතමින්…',
      disclaimer: 'LifeLamp යනු AI එකකි. එය සාමාන්‍ය මඟපෙන්වීමක් දෙයි, වෛද්‍ය, නීති හෝ මූල්‍ය උපදෙස් නොවේ.',
      freeLeft: 'මෙම සතියේ නොමිලේ පණිවිඩ {{count}}ක් ඉතිරියි',
      learned: 'සටහන් කළා: {{topic}}',
      outOfFree: 'ඔබ මෙම සතියේ නොමිලේ පණිවිඩ භාවිත කර ඇති අතර ප්‍රමාණවත් ලකුණු නැත.',
      topUp: 'Pi මඟින් ලකුණු එකතු කරන්න',
      clear: 'කතාබහ මකන්න',
      clearConfirm: 'මෙම සංවාදය මකන්නද? LifeLamp ඉගෙනගත් දේ ඔබ පෞද්ගලිකත්ව පිටුවෙන් මකන තුරු පවතී.',
      error: 'ඔබේ පණිවිඩය යැවුණේ නැත. කරුණාකර නැවත උත්සාහ කරන්න.',
      startVoice: 'ඔබේ පණිවිඩය කියන්න',
      stopVoice: 'පටිගත කිරීම නවත්වන්න',
      listening: 'සවන් දෙමින්…',
      voiceError: 'ඇහුණේ නැහැ. කරුණාකර නැවත උත්සාහ කරන්න හෝ ටයිප් කරන්න.',
      saveReminder: 'සිහිකැඳවීම සුරකින්නද?',
      reminderSaved: 'සිහිකැඳවීම සුරැකුණා',
      findNearMe: 'මෙය මා අසලින් සොයන්නද?',
      addCategory: '{{category}} එක් කරන්නද?',
      addCategoryFree: 'නොමිලේ ස්ථාන {{count}}ක් ඉතිරියි',
      addCategoryPaid: 'සතියකට ලකුණු {{cost}}කට එක් කරන්න',
      add: 'එක් කරන්න',
      dismiss: 'දැන් නොවේ'
    },
    crisis: {
      title: 'ඔබ තනි නැහැ',
      body: 'ඔබ අනතුරක නම්, දැන්ම ප්‍රාදේශීය හදිසි ඇමතුම් අංකයට අමතන්න. මෙම සේවාවලට වහාම උදව් කළ හැක:',
      trusted: 'දැන්ම ඔබ විශ්වාස කරන කෙනෙකු සමඟ කතා කරන්න: පවුලේ අයෙකු, මිතුරෙකු හෝ අසල්වැසියෙකු.',
      call: '{{number}} අමතන්න',
      directory: 'ඔබේ රටේ උපකාරක සේවාවක් සොයන්න',
      unverified: 'අංක තහවුරු කරමින් පවතී. එකක් ක්‍රියා නොකරයි නම්, ප්‍රාදේශීය හදිසි අංකයට අමතන්න.'
    },
    reminders: {
      title: 'සිහිකැඳවීම්',
      add: 'සිහිකැඳවීමක් එක් කරන්න',
      text: 'මා ඔබට මතක් කළ යුත්තේ කුමක්ද?',
      date: 'දිනය',
      time: 'වේලාව',
      repeat: 'නැවත නැවත',
      repeats: { none: 'නැවත නොවේ', daily: 'සෑම දිනකම', weekly: 'සෑම සතියකම', monthly: 'සෑම මාසයකම', yearly: 'සෑම වසරකම' },
      save: 'සුරකින්න',
      empty: 'තවම සිහිකැඳවීම් නැත. මෙතැනින් එකක් එක් කරන්න, නැතහොත් කතාබහේදී LifeLamp ට මතක් කරන්න කියන්න.',
      upcoming: 'ඉදිරියට',
      done: 'අවසන්',
      markDone: 'අවසන් ලෙස සලකුණු කරන්න',
      snooze: 'පැය 1කින් මතක් කරන්න',
      delete: 'මකන්න',
      today: 'අද',
      fromChat: 'කතාබහෙන්',
      overdue: 'නියමිතයි'
    },
    bell: {
      title: 'දැනුම්දීම්',
      empty: 'තවම දැනුම්දීම් නැත.',
      reminderDue: 'සිහිකැඳවීම: {{text}}',
      markAllRead: 'සියල්ල කියවූ ලෙස සලකුණු කරන්න'
    },
    privacy: {
      title: 'LifeLamp මා ගැන දන්නා දේ',
      intro: 'ඔබේ කතාබහෙන්, ඔබට පාඩම් තෝරාගැනීමට LifeLamp මාතෘකා සටහන් කරයි. මෙම ලැයිස්තුව දැකිය හැක්කේ ඔබට පමණි. ඕනෑම දෙයක් නිහඬ කිරීමට හෝ මකා දැමීමට හැක.',
      autoTagging: 'මගේ කතාබහෙන් ඉගෙන ගන්න',
      autoTaggingHelp: 'අක්‍රිය කළ විට, LifeLamp ඔබේ කතාබහෙන් නව මාතෘකා සටහන් නොකරයි.',
      empty: 'තවම කිසිවක් සටහන් කර නැත.',
      signals: { weakness: 'දියුණු කරමින්', interest: 'උනන්දුවක්', goal: 'ඉලක්කය' },
      strength: 'වාර {{count}}ක් සඳහන් කළා',
      mute: 'සටහන් නොකරන්න',
      unmute: 'නැවත සටහන් කරන්න',
      muted: 'සටහන් නොකෙරේ',
      delete: 'මකන්න',
      chatRetention: 'කතාබහ පණිවිඩ දින 30කට පසු ස්වයංක්‍රීයව මැකේ.'
    },
    rail: { todayEmpty: 'අද කිසිවක් නැත.' }
  },
  ta: {
    chat: {
      title: 'LifeLamp உடன் பேசுங்கள்',
      placeholder: 'உங்கள் செய்தியைத் தட்டச்சு செய்யுங்கள்…',
      send: 'அனுப்பு',
      auto: 'தானியங்கி',
      roleLabel: 'யார் பதிலளிக்க வேண்டும்?',
      empty: 'வணக்கம்! இன்று உங்கள் மனதில் என்ன இருக்கிறது? உங்கள் சொந்த மொழியில் எதையும் கேளுங்கள்.',
      thinking: 'LifeLamp சிந்திக்கிறது…',
      disclaimer: 'LifeLamp ஒரு AI. இது பொதுவான வழிகாட்டலை வழங்குகிறது, மருத்துவ, சட்ட அல்லது நிதி ஆலோசனை அல்ல.',
      freeLeft: 'இந்த வாரம் {{count}} இலவச செய்திகள் மீதமுள்ளன',
      learned: 'குறிக்கப்பட்டது: {{topic}}',
      outOfFree: 'இந்த வாரத்தின் இலவச செய்திகளைப் பயன்படுத்திவிட்டீர்கள், போதுமான புள்ளிகள் இல்லை.',
      topUp: 'Pi மூலம் புள்ளிகளைச் சேர்க்கவும்',
      clear: 'உரையாடலை அழி',
      clearConfirm: 'இந்த உரையாடலை நீக்கவா? LifeLamp கற்றுக்கொண்டவை தனியுரிமைப் பக்கத்தில் நீங்கள் நீக்கும் வரை இருக்கும்.',
      error: 'உங்கள் செய்தி அனுப்பப்படவில்லை. மீண்டும் முயற்சிக்கவும்.',
      startVoice: 'உங்கள் செய்தியைப் பேசுங்கள்',
      stopVoice: 'பதிவை நிறுத்து',
      listening: 'கேட்கிறது…',
      voiceError: 'கேட்கவில்லை. மீண்டும் முயற்சிக்கவும் அல்லது தட்டச்சு செய்யவும்.',
      saveReminder: 'நினைவூட்டலைச் சேமிக்கவா?',
      reminderSaved: 'நினைவூட்டல் சேமிக்கப்பட்டது',
      findNearMe: 'இதை எனக்கு அருகில் தேடவா?',
      addCategory: '{{category}} சேர்க்கவா?',
      addCategoryFree: '{{count}} இலவச இடம் மீதமுள்ளது',
      addCategoryPaid: 'வாரத்திற்கு {{cost}} புள்ளிகளுக்குச் சேர்க்கவும்',
      add: 'சேர்',
      dismiss: 'இப்போது வேண்டாம்'
    },
    crisis: {
      title: 'நீங்கள் தனியாக இல்லை',
      body: 'நீங்கள் ஆபத்தில் இருந்தால், இப்போதே உள்ளூர் அவசர எண்ணை அழையுங்கள். இந்தச் சேவைகள் உடனடியாக உதவ முடியும்:',
      trusted: 'இப்போதே நீங்கள் நம்பும் ஒருவரிடம் பேசுங்கள்: குடும்ப உறுப்பினர், நண்பர் அல்லது அயலவர்.',
      call: '{{number}} அழை',
      directory: 'உங்கள் நாட்டில் உதவி எண்ணைக் கண்டறியவும்',
      unverified: 'எண்கள் சரிபார்க்கப்படுகின்றன. ஒன்று வேலை செய்யாவிட்டால், உள்ளூர் அவசர எண்ணை அழையுங்கள்.'
    },
    reminders: {
      title: 'நினைவூட்டல்கள்',
      add: 'நினைவூட்டலைச் சேர்',
      text: 'எதைப் பற்றி நினைவூட்ட வேண்டும்?',
      date: 'தேதி',
      time: 'நேரம்',
      repeat: 'மீண்டும்',
      repeats: { none: 'மீண்டும் இல்லை', daily: 'தினமும்', weekly: 'வாரந்தோறும்', monthly: 'மாதந்தோறும்', yearly: 'ஆண்டுதோறும்' },
      save: 'சேமி',
      empty: 'இதுவரை நினைவூட்டல்கள் இல்லை. இங்கே ஒன்றைச் சேர்க்கவும், அல்லது உரையாடலில் LifeLamp-இடம் நினைவூட்டச் சொல்லுங்கள்.',
      upcoming: 'வரவிருப்பவை',
      done: 'முடிந்தவை',
      markDone: 'முடிந்ததாகக் குறி',
      snooze: '1 மணி நேரம் தள்ளிவை',
      delete: 'நீக்கு',
      today: 'இன்று',
      fromChat: 'உரையாடலிலிருந்து',
      overdue: 'நேரம் வந்தது'
    },
    bell: {
      title: 'அறிவிப்புகள்',
      empty: 'இதுவரை அறிவிப்புகள் இல்லை.',
      reminderDue: 'நினைவூட்டல்: {{text}}',
      markAllRead: 'அனைத்தையும் படித்ததாகக் குறி'
    },
    privacy: {
      title: 'LifeLamp என்னைப் பற்றி அறிந்தவை',
      intro: 'உங்கள் உரையாடல்களிலிருந்து, உங்களுக்கான பாடங்களைத் தேர்ந்தெடுக்க LifeLamp தலைப்புகளைக் குறிக்கிறது. இந்தப் பட்டியலை நீங்கள் மட்டுமே பார்க்க முடியும். எதையும் நிறுத்தலாம் அல்லது நீக்கலாம்.',
      autoTagging: 'என் உரையாடல்களிலிருந்து கற்றுக்கொள்',
      autoTaggingHelp: 'அணைக்கப்பட்டால், LifeLamp உங்கள் உரையாடல்களிலிருந்து புதிய தலைப்புகளைக் குறிக்காது.',
      empty: 'இதுவரை எதுவும் குறிக்கப்படவில்லை.',
      signals: { weakness: 'மேம்படுத்துகிறேன்', interest: 'ஆர்வம்', goal: 'இலக்கு' },
      strength: '{{count}} முறை குறிப்பிடப்பட்டது',
      mute: 'கண்காணிக்க வேண்டாம்',
      unmute: 'மீண்டும் கண்காணி',
      muted: 'கண்காணிக்கப்படவில்லை',
      delete: 'நீக்கு',
      chatRetention: 'உரையாடல் செய்திகள் 30 நாட்களுக்குப் பிறகு தானாக நீக்கப்படும்.'
    },
    rail: { todayEmpty: 'இன்று எதுவும் இல்லை.' }
  }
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
