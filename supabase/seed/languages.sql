-- The 20 launch languages (Section 2C). Must run before countries.sql.
insert into languages (code, native_name, english_name, rtl, speech_locale, font_family, sort_order) values
  ('en',  'English',          'English',              false, 'en-US', 'Noto Sans',                  1),
  ('si',  'සිංහල',            'Sinhala',              false, 'si-LK', 'Noto Sans Sinhala',          2),
  ('ta',  'தமிழ்',            'Tamil',                false, 'ta-IN', 'Noto Sans Tamil',            3),
  ('hi',  'हिन्दी',            'Hindi',                false, 'hi-IN', 'Noto Sans Devanagari',       4),
  ('bn',  'বাংলা',             'Bengali',              false, 'bn-BD', 'Noto Sans Bengali',          5),
  ('ur',  'اردو',             'Urdu',                 true,  'ur-PK', 'Noto Nastaliq Urdu',         6),
  ('ar',  'العربية',          'Arabic',               true,  'ar-SA', 'Noto Sans Arabic',           7),
  ('es',  'Español',          'Spanish',              false, 'es-ES', 'Noto Sans',                  8),
  ('pt',  'Português',        'Portuguese',           false, 'pt-BR', 'Noto Sans',                  9),
  ('fr',  'Français',         'French',               false, 'fr-FR', 'Noto Sans',                 10),
  ('zh',  '简体中文',          'Chinese (Simplified)', false, 'zh-CN', 'Noto Sans SC',              11),
  ('ja',  '日本語',            'Japanese',             false, 'ja-JP', 'Noto Sans JP',              12),
  ('ko',  '한국어',            'Korean',               false, 'ko-KR', 'Noto Sans KR',              13),
  ('vi',  'Tiếng Việt',       'Vietnamese',           false, 'vi-VN', 'Noto Sans',                 14),
  ('th',  'ไทย',              'Thai',                 false, 'th-TH', 'Noto Sans Thai',            15),
  ('id',  'Bahasa Indonesia', 'Indonesian',           false, 'id-ID', 'Noto Sans',                 16),
  ('ms',  'Bahasa Melayu',    'Malay',                false, 'ms-MY', 'Noto Sans',                 17),
  ('fil', 'Filipino',         'Filipino',             false, 'fil-PH','Noto Sans',                 18),
  ('ru',  'Русский',          'Russian',              false, 'ru-RU', 'Noto Sans',                 19),
  ('de',  'Deutsch',          'German',               false, 'de-DE', 'Noto Sans',                 20)
on conflict (code) do nothing;
