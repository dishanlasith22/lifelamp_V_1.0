-- Profile foundation seeds (Section 2A): age bands, life situations, fields, app settings.

insert into age_groups (key, min_age, max_age, labels, sort_order) values
  ('18-22', 18, 22,   '{"en":"18–22","si":"අවු. 18–22","ta":"18–22 வயது"}', 1),
  ('23-27', 23, 27,   '{"en":"23–27","si":"අවු. 23–27","ta":"23–27 வயது"}', 2),
  ('28-32', 28, 32,   '{"en":"28–32","si":"අවු. 28–32","ta":"28–32 வயது"}', 3),
  ('33-37', 33, 37,   '{"en":"33–37","si":"අවු. 33–37","ta":"33–37 வயது"}', 4),
  ('38-44', 38, 44,   '{"en":"38–44","si":"අවු. 38–44","ta":"38–44 வயது"}', 5),
  ('45-54', 45, 54,   '{"en":"45–54","si":"අවු. 45–54","ta":"45–54 வயது"}', 6),
  ('55-64', 55, 64,   '{"en":"55–64","si":"අවු. 55–64","ta":"55–64 வயது"}', 7),
  ('65+',   65, null, '{"en":"65+","si":"අවු. 65+","ta":"65+ வயது"}',     8)
on conflict (key) do nothing;

insert into life_situations (key, labels, asks_study_field, asks_work_field, sort_order) values
  ('studying',             '{"en":"Studying","si":"ඉගෙනුම ලබමින්","ta":"படித்துக்கொண்டிருக்கிறேன்"}', true,  false, 1),
  ('working',              '{"en":"Working","si":"රැකියාවේ නියුතු","ta":"வேலை செய்கிறேன்"}',          false, true,  2),
  ('studying_and_working', '{"en":"Studying & working","si":"ඉගෙනුම සහ රැකියාව","ta":"படிப்பும் வேலையும்"}', true, true, 3),
  ('job_seeking',          '{"en":"Looking for work","si":"රැකියාවක් සොයමින්","ta":"வேலை தேடுகிறேன்"}', false, true,  4),
  ('self_employed',        '{"en":"Self-employed","si":"ස්වයං රැකියා","ta":"சுயதொழில்"}',               false, true,  5),
  ('homemaker',            '{"en":"Homemaker","si":"ගෘහණිය / ගෘහ කටයුතු","ta":"இல்லத்தரசி / வீட்டு நிர்வாகம்"}', false, false, 6),
  ('retired',              '{"en":"Retired","si":"විශ්‍රාමික","ta":"ஓய்வு பெற்றவர்"}',                false, false, 7),
  ('other',                '{"en":"Other","si":"වෙනත්","ta":"மற்றவை"}',                              false, false, 8)
on conflict (key) do nothing;

-- Broad fields only (never a school, employer or job title). Level 1 then level 2.
insert into fields (key, scope, labels, sort_order) values
  ('engineering',          'both', '{"en":"Engineering","si":"ඉංජිනේරු","ta":"பொறியியல்"}', 1),
  ('it_software',          'both', '{"en":"IT & software","si":"තොරතුරු තාක්ෂණය","ta":"தகவல் தொழில்நுட்பம்"}', 2),
  ('medicine_health',      'both', '{"en":"Medicine & health","si":"වෛද්‍ය සහ සෞඛ්‍ය","ta":"மருத்துவம் & சுகாதாரம்"}', 3),
  ('accounting_finance',   'both', '{"en":"Accounting & finance","si":"ගිණුම්කරණය සහ මූල්‍ය","ta":"கணக்கியல் & நிதி"}', 4),
  ('business_sales',       'both', '{"en":"Business & sales","si":"ව්‍යාපාර සහ විකුණුම්","ta":"வணிகம் & விற்பனை"}', 5),
  ('teaching',             'both', '{"en":"Teaching & education","si":"ඉගැන්වීම","ta":"கற்பித்தல்"}', 6),
  ('science',              'study','{"en":"Science","si":"විද්‍යාව","ta":"அறிவியல்"}', 7),
  ('arts_humanities',      'study','{"en":"Arts & humanities","si":"කලා","ta":"கலை & மானுடவியல்"}', 8),
  ('law',                  'both', '{"en":"Law","si":"නීතිය","ta":"சட்டம்"}', 9),
  ('agriculture',          'both', '{"en":"Agriculture","si":"කෘෂිකර්මය","ta":"விவசாயம்"}', 10),
  ('arts_media',           'work', '{"en":"Arts, media & design","si":"කලා, මාධ්‍ය සහ නිර්මාණ","ta":"கலை, ஊடகம் & வடிவமைப்பு"}', 11),
  ('trades_technical',     'both', '{"en":"Trades & technical","si":"කාර්මික","ta":"தொழில்நுட்பத் தொழில்கள்"}', 12),
  ('hospitality_tourism',  'both', '{"en":"Hospitality & tourism","si":"ආගන්තුක සත්කාර සහ සංචාරක","ta":"விருந்தோம்பல் & சுற்றுலா"}', 13),
  ('transport_driving',    'work', '{"en":"Transport & driving","si":"ප්‍රවාහන සහ රියදුරු","ta":"போக்குவரத்து & ஓட்டுநர்"}', 14),
  ('construction',         'work', '{"en":"Construction","si":"ඉදිකිරීම්","ta":"கட்டுமானம்"}', 15),
  ('public_service',       'work', '{"en":"Public service","si":"රාජ්‍ය සේවය","ta":"அரச சேவை"}', 16),
  ('armed_forces_police',  'work', '{"en":"Armed forces & police","si":"ත්‍රිවිධ හමුදා සහ පොලිසිය","ta":"ஆயுதப்படை & காவல்துறை"}', 17),
  ('manufacturing',        'work', '{"en":"Manufacturing & factory","si":"නිෂ්පාදන / කර්මාන්තශාලා","ta":"உற்பத்தி & தொழிற்சாலை"}', 18),
  ('other',                'both', '{"en":"Other","si":"වෙනත්","ta":"மற்றவை"}', 99)
on conflict (key) do nothing;

insert into fields (key, parent_id, scope, labels, sort_order)
select v.key, p.id, v.scope, v.labels::jsonb, v.sort_order
from (values
  ('civil_engineering',      'engineering', 'both', '{"en":"Civil","si":"සිවිල්","ta":"குடிசார்"}', 1),
  ('electrical_engineering', 'engineering', 'both', '{"en":"Electrical & electronic","si":"විදුලි සහ ඉලෙක්ට්‍රොනික","ta":"மின் & மின்னணு"}', 2),
  ('mechanical_engineering', 'engineering', 'both', '{"en":"Mechanical","si":"යාන්ත්‍රික","ta":"இயந்திரவியல்"}', 3),
  ('nursing',                'medicine_health', 'both', '{"en":"Nursing & care","si":"හෙද සේවය","ta":"தாதியர்"}', 1),
  ('software_development',   'it_software', 'both', '{"en":"Software development","si":"මෘදුකාංග සංවර්ධනය","ta":"மென்பொருள் உருவாக்கம்"}', 1)
) as v(key, parent_key, scope, labels, sort_order)
join fields p on p.key = v.parent_key
on conflict (key) do nothing;

-- App settings (all admin-editable; Sections 6.2, 10.2).
insert into app_settings (key, value) values
  ('daily_feed_limit',               '5'),
  ('weakness_drip_days',             '2'),
  ('free_daily_chat_messages',       '20'),
  ('free_daily_article_generations', '3'),
  ('auto_approve_non_sensitive',     'false'),
  ('companion_chat_retention_days',  '30'),
  ('match_chat_retention_days',      '90'),
  ('lifetime_instructions',          '"Help the user grow steadily across all six dimensions with small, realistic weekly steps. Respect every culture and religion. Never be preachy."'),
  ('report_suspend_threshold',       '3'),
  ('free_category_limit',            '3'),
  ('category_change_limit_per_30d',  '4'),
  ('points_per_pi',                  '100'),
  ('topup_packages',                 '[{"id":"pi1","pi_amount":1,"bonus_points":0},{"id":"pi5","pi_amount":5,"bonus_points":25},{"id":"pi10","pi_amount":10,"bonus_points":100}]'),
  ('min_topup_pi',                   '1'),
  ('weekly_free',                    '{"chat_messages":100,"match_chats":1,"goods_searches":10,"voice_transcriptions":20}'),
  ('point_costs',                    '{"chat_message":1,"voice_transcription":1,"extra_category_per_week":20,"match_chat_open":10,"goods_search":2,"where_to_find":1,"stars_guide":20}'),
  ('low_balance_threshold_points',   '30'),
  ('ai_kill_switch',                 'false'),
  ('default_ai_daily_cap_per_user',  '200'),
  ('allow_sealed_food',              'false')
on conflict (key) do nothing;
