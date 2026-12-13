// One-off merge of M4 UI strings into en/si/ta (kept in repo for reference).
import { readFileSync, writeFileSync } from 'node:fs';

const S = {
  en: {
    bell: {
      types: {
        low_balance: 'Your points are running low ({{balance}} left). Top up with Pi to keep going.',
        monthly_topup: "It's been a month since your last top-up. Balance: {{balance}} points.",
        category_paused: '{{count}} extra categories were paused: not enough points for this week.',
      },
    },
    categories: {
      limitBody:
        'All free slots are used. Extra categories cost {{cost}} points per week: charged now for this week, then every Monday.',
      addPaid: 'Add for {{cost}} points/week',
      paidSlot: 'Paid slot',
    },
    wallet: {
      topUpTitle: 'Top up with Pi',
      choosePackage: 'Choose a package',
      piAmount: '{{amount}} π',
      pointsValue: '{{count}} points',
      bonus: '+{{count}} bonus points',
      payWithPi: 'Pay {{amount}} π',
      devTopUp: 'Simulate top-up (dev only)',
      paying: 'Waiting for Pi…',
      memo: 'LifeLamp wallet top-up: {{points}} points',
      policy:
        'Points are LifeLamp app credits. They can only be used inside LifeLamp, cannot be transferred to other users, cannot be withdrawn or converted back to Pi, and are non-refundable.',
      openInPi: 'Open LifeLamp in the Pi Browser to top up.',
      neededNote: 'You need {{count}} more points for this.',
      successTitle: '{{points}} points added!',
      newBalance: 'New balance: {{balance}} points',
      error: {
        cancelled: 'Payment cancelled. Nothing was charged.',
        failed:
          "The payment didn't go through. If Pi was taken, your points will be added automatically within a few minutes.",
        blocked: 'Top-ups are not available for this account right now.',
      },
      balance: 'Points balance',
      weeksLeft: 'Lasts about {{count}} weeks at your current usage',
      weeksLeftUnknown: "You haven't spent points yet",
      lowBalance: 'Your balance is low. Top up to keep chatting after your free messages.',
      monthlyHint: 'Tip: one top-up a month is usually enough.',
      thisWeek: "This week's free allowance",
      meters: {
        chat: 'Chat messages',
        voice: 'Voice transcriptions',
        goods: 'Goods searches',
        match: 'Match chats',
      },
      afterFree:
        'After the free allowance, each chat message costs {{chat}} point. Feed lessons are always free.',
      categoriesTitle: 'Extra categories',
      paidCategories: '{{active}} active, {{paused}} paused',
      upcomingCharge: 'Next charge: {{points}} points on {{date}}',
      noUpcomingCharge: 'No weekly charges. Your categories are all free.',
      tabs: { points: 'Points history', payments: 'Pi payments' },
      noHistory: 'No points activity yet.',
      noPayments: 'No Pi payments yet.',
      loadMore: 'Load more',
      balanceAfter: 'Balance {{count}}',
      viewTx: 'View transaction',
      reasons: {
        topup: 'Top-up with Pi',
        chat_message: 'Chat message',
        voice_transcription: 'Voice transcription',
        extra_category_week: 'Extra category (week)',
        match_chat_open: 'Match chat opened',
        goods_search: 'Goods search',
        where_to_find: '"Where to find" guidance',
        admin_adjust: 'Adjustment by LifeLamp',
        reversal: 'Refund',
      },
      status: {
        created: 'Started',
        approved: 'Waiting',
        completed: 'Completed',
        cancelled: 'Cancelled',
        failed: 'Failed',
      },
    },
  },
  si: {
    bell: {
      types: {
        low_balance: 'ඔබේ points අඩු වෙමින් (ඉතිරි {{balance}}). දිගටම භාවිතා කිරීමට Pi මඟින් top up කරන්න.',
        monthly_topup: 'අවසන් top-up එකට මාසයක් ගත වුණා. ශේෂය: points {{balance}}.',
        category_paused: 'මේ සතියට points මදි නිසා අමතර කාණ්ඩ {{count}}ක් නතර කළා.',
      },
    },
    categories: {
      limitBody:
        'නොමිලේ slots සියල්ල භාවිතා කර ඇත. අමතර කාණ්ඩයකට සතියකට points {{cost}}ක් වැය වේ: මේ සතියට දැන්ම, ඉන්පසු සෑම සඳුදාවකම.',
      addPaid: 'සතියකට points {{cost}}කට එක් කරන්න',
      paidSlot: 'ගෙවන slot',
    },
    wallet: {
      topUpTitle: 'Pi මඟින් top up කරන්න',
      choosePackage: 'පැකේජයක් තෝරන්න',
      piAmount: '{{amount}} π',
      pointsValue: 'points {{count}}',
      bonus: '+ bonus points {{count}}',
      payWithPi: '{{amount}} π ගෙවන්න',
      devTopUp: 'Top-up අනුකරණය (dev පමණි)',
      paying: 'Pi එනතුරු රැඳී සිටී…',
      memo: 'LifeLamp wallet top-up: points {{points}}',
      policy:
        'Points යනු LifeLamp app credits ය. ඒවා LifeLamp තුළ පමණක් භාවිතා කළ හැකි අතර, වෙනත් අයට මාරු කළ නොහැක, ආපසු Pi බවට හරවා ගැනීමට හෝ ලබා ගැනීමට නොහැක, ආපසු ගෙවනු නොලැබේ.',
      openInPi: 'Top up කිරීමට LifeLamp, Pi Browser තුළ විවෘත කරන්න.',
      neededNote: 'මේ සඳහා තවත් points {{count}}ක් අවශ්‍යයි.',
      successTitle: 'points {{points}}ක් එකතු කළා!',
      newBalance: 'නව ශේෂය: points {{balance}}',
      error: {
        cancelled: 'ගෙවීම අවලංගු කළා. කිසිවක් අය කළේ නැහැ.',
        failed: 'ගෙවීම සාර්ථක වුණේ නැහැ. Pi අඩු වී ඇත්නම්, මිනිත්තු කිහිපයකින් ඔබේ points ස්වයංක්‍රීයව එකතු වේ.',
        blocked: 'මේ ගිණුමට දැනට top-up කළ නොහැක.',
      },
      balance: 'Points ශේෂය',
      weeksLeft: 'වර්තමාන භාවිතයට අනුව සති {{count}}ක් පමණ ප්‍රමාණවත්',
      weeksLeftUnknown: 'ඔබ තවම points වැය කර නැහැ',
      lowBalance: 'ඔබේ ශේෂය අඩුයි. නොමිලේ පණිවිඩවලින් පසුවත් chat කිරීමට top up කරන්න.',
      monthlyHint: 'ඉඟිය: සාමාන්‍යයෙන් මාසයකට එක් top-up එකක් ප්‍රමාණවත්.',
      thisWeek: 'මේ සතියේ නොමිලේ සීමාව',
      meters: { chat: 'Chat පණිවිඩ', voice: 'හඬ පරිවර්තන', goods: 'භාණ්ඩ සෙවීම්', match: 'Match chats' },
      afterFree: 'නොමිලේ සීමාවෙන් පසු, සෑම chat පණිවිඩයකටම point {{chat}}ක්. Feed පාඩම් සැමවිටම නොමිලේ.',
      categoriesTitle: 'අමතර කාණ්ඩ',
      paidCategories: 'සක්‍රිය {{active}}, නතර කළ {{paused}}',
      upcomingCharge: 'ඊළඟ අයකිරීම: {{date}} දින points {{points}}',
      noUpcomingCharge: 'සතිපතා අයකිරීම් නැහැ. ඔබේ කාණ්ඩ සියල්ල නොමිලේ.',
      tabs: { points: 'Points ඉතිහාසය', payments: 'Pi ගෙවීම්' },
      noHistory: 'තවම points ක්‍රියාකාරකම් නැහැ.',
      noPayments: 'තවම Pi ගෙවීම් නැහැ.',
      loadMore: 'තවත් පෙන්වන්න',
      balanceAfter: 'ශේෂය {{count}}',
      viewTx: 'ගනුදෙනුව බලන්න',
      reasons: {
        topup: 'Pi මඟින් top-up',
        chat_message: 'Chat පණිවිඩය',
        voice_transcription: 'හඬ පරිවර්තනය',
        extra_category_week: 'අමතර කාණ්ඩය (සතිය)',
        match_chat_open: 'Match chat විවෘත කළා',
        goods_search: 'භාණ්ඩ සෙවීම',
        where_to_find: '"කොහෙන් ලබාගන්නද" උපදෙස්',
        admin_adjust: 'LifeLamp සකස් කිරීම',
        reversal: 'ආපසු ගෙවීම',
      },
      status: {
        created: 'ආරම්භ කළා',
        approved: 'රැඳී සිටී',
        completed: 'සම්පූර්ණයි',
        cancelled: 'අවලංගුයි',
        failed: 'අසාර්ථකයි',
      },
    },
  },
  ta: {
    bell: {
      types: {
        low_balance: 'உங்கள் புள்ளிகள் குறைகின்றன ({{balance}} மீதம்). தொடர Pi மூலம் டாப்-அப் செய்யுங்கள்.',
        monthly_topup: 'கடைசி டாப்-அப்பிலிருந்து ஒரு மாதம் ஆகிவிட்டது. இருப்பு: {{balance}} புள்ளிகள்.',
        category_paused: 'இந்த வாரத்துக்குப் போதுமான புள்ளிகள் இல்லாததால் {{count}} கூடுதல் வகைகள் இடைநிறுத்தப்பட்டன.',
      },
    },
    categories: {
      limitBody:
        'இலவச இடங்கள் அனைத்தும் பயன்படுத்தப்பட்டுள்ளன. கூடுதல் வகைக்கு வாரத்துக்கு {{cost}} புள்ளிகள்: இந்த வாரத்துக்கு இப்போதே, பின்னர் ஒவ்வொரு திங்களும்.',
      addPaid: 'வாரத்துக்கு {{cost}} புள்ளிகளுக்குச் சேர்',
      paidSlot: 'கட்டண இடம்',
    },
    wallet: {
      topUpTitle: 'Pi மூலம் டாப்-அப்',
      choosePackage: 'ஒரு தொகுப்பைத் தேர்ந்தெடுக்கவும்',
      piAmount: '{{amount}} π',
      pointsValue: '{{count}} புள்ளிகள்',
      bonus: '+{{count}} போனஸ் புள்ளிகள்',
      payWithPi: '{{amount}} π செலுத்து',
      devTopUp: 'டாப்-அப் உருவகப்படுத்து (dev மட்டும்)',
      paying: 'Pi-க்காகக் காத்திருக்கிறது…',
      memo: 'LifeLamp wallet டாப்-அப்: {{points}} புள்ளிகள்',
      policy:
        'புள்ளிகள் LifeLamp செயலி கடன்கள். அவற்றை LifeLamp-க்குள் மட்டுமே பயன்படுத்த முடியும்; பிற பயனர்களுக்கு மாற்ற முடியாது, திரும்பப் பெறவோ Pi ஆக மாற்றவோ முடியாது, பணம் திருப்பித் தரப்படாது.',
      openInPi: 'டாப்-அப் செய்ய LifeLamp-ஐ Pi Browser-இல் திறக்கவும்.',
      neededNote: 'இதற்கு இன்னும் {{count}} புள்ளிகள் தேவை.',
      successTitle: '{{points}} புள்ளிகள் சேர்க்கப்பட்டன!',
      newBalance: 'புதிய இருப்பு: {{balance}} புள்ளிகள்',
      error: {
        cancelled: 'கட்டணம் ரத்து செய்யப்பட்டது. எதுவும் வசூலிக்கப்படவில்லை.',
        failed: 'கட்டணம் நிறைவடையவில்லை. Pi எடுக்கப்பட்டிருந்தால், சில நிமிடங்களில் உங்கள் புள்ளிகள் தானாகச் சேர்க்கப்படும்.',
        blocked: 'இந்தக் கணக்குக்கு தற்போது டாப்-அப் கிடைக்கவில்லை.',
      },
      balance: 'புள்ளிகள் இருப்பு',
      weeksLeft: 'தற்போதைய பயன்பாட்டில் சுமார் {{count}} வாரங்கள் போதும்',
      weeksLeftUnknown: 'நீங்கள் இன்னும் புள்ளிகளைச் செலவிடவில்லை',
      lowBalance: 'உங்கள் இருப்பு குறைவாக உள்ளது. இலவச செய்திகளுக்குப் பிறகும் அரட்டையடிக்க டாப்-அப் செய்யுங்கள்.',
      monthlyHint: 'குறிப்பு: மாதத்துக்கு ஒரு டாப்-அப் பொதுவாகப் போதுமானது.',
      thisWeek: 'இந்த வாரத்தின் இலவச அளவு',
      meters: {
        chat: 'அரட்டை செய்திகள்',
        voice: 'குரல் படியெடுப்புகள்',
        goods: 'பொருள் தேடல்கள்',
        match: 'பொருத்த அரட்டைகள்',
      },
      afterFree: 'இலவச அளவுக்குப் பிறகு, ஒவ்வொரு அரட்டைச் செய்திக்கும் {{chat}} புள்ளி. Feed பாடங்கள் எப்போதும் இலவசம்.',
      categoriesTitle: 'கூடுதல் வகைகள்',
      paidCategories: '{{active}} செயலில், {{paused}} இடைநிறுத்தம்',
      upcomingCharge: 'அடுத்த கட்டணம்: {{date}} அன்று {{points}} புள்ளிகள்',
      noUpcomingCharge: 'வாராந்திரக் கட்டணம் இல்லை. உங்கள் வகைகள் அனைத்தும் இலவசம்.',
      tabs: { points: 'புள்ளிகள் வரலாறு', payments: 'Pi கட்டணங்கள்' },
      noHistory: 'இன்னும் புள்ளிகள் செயல்பாடு இல்லை.',
      noPayments: 'இன்னும் Pi கட்டணங்கள் இல்லை.',
      loadMore: 'மேலும் காட்டு',
      balanceAfter: 'இருப்பு {{count}}',
      viewTx: 'பரிவர்த்தனையைப் பார்',
      reasons: {
        topup: 'Pi மூலம் டாப்-அப்',
        chat_message: 'அரட்டைச் செய்தி',
        voice_transcription: 'குரல் படியெடுப்பு',
        extra_category_week: 'கூடுதல் வகை (வாரம்)',
        match_chat_open: 'பொருத்த அரட்டை திறக்கப்பட்டது',
        goods_search: 'பொருள் தேடல்',
        where_to_find: '"எங்கே கிடைக்கும்" வழிகாட்டல்',
        admin_adjust: 'LifeLamp சரிசெய்தல்',
        reversal: 'திருப்பிச் செலுத்தல்',
      },
      status: {
        created: 'தொடங்கியது',
        approved: 'காத்திருக்கிறது',
        completed: 'நிறைவு',
        cancelled: 'ரத்து',
        failed: 'தோல்வி',
      },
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
