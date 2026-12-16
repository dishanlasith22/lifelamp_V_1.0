-- Six development dimensions and the 1–5 rubric (Objective 4).
insert into dimensions (key, labels, sort_order) values
  ('language',  '{"en":"Language & communication","si":"භාෂාව","ta":"மொழி & தொடர்பாடல்"}', 1),
  ('thinking',  '{"en":"Thinking","si":"චින්තනය","ta":"சிந்தனை"}', 2),
  ('attitude',  '{"en":"Attitude","si":"ආකල්ප","ta":"மனப்பான்மை"}', 3),
  ('knowledge', '{"en":"Knowledge","si":"දැනුම","ta":"அறிவு"}', 4),
  ('skills',    '{"en":"Skills","si":"හැකියාව","ta":"திறன்கள்"}', 5),
  ('values',    '{"en":"Values","si":"සාර ධර්ම","ta":"விழுமியங்கள்"}', 6)
on conflict (key) do nothing;

-- No "actions done" criteria: lessons have no small action any more (migration 0018); reading completes a lesson.
insert into dimension_levels (dimension_key, level, labels, description, criteria)
select d.key, lv.level, jsonb_build_object('en', lv.name), jsonb_build_object('en', lv.descr), lv.criteria::jsonb
from dimensions d
cross join (values
  (1, 'Starting',   'You have started exploring this area.',                     '{"lessons_completed":0,"actions_done":0,"reflections":0}'),
  (2, 'Building',   'You are learning the basics and trying small actions.',     '{"lessons_completed":3,"actions_done":0,"reflections":1}'),
  (3, 'Growing',    'You apply what you learn regularly.',                       '{"lessons_completed":8,"actions_done":0,"reflections":3}'),
  (4, 'Strong',     'This is becoming a strength you can rely on.',              '{"lessons_completed":15,"actions_done":0,"reflections":6}'),
  (5, 'Guiding',    'You live this well and can help others grow in it.',        '{"lessons_completed":25,"actions_done":0,"reflections":10}')
) as lv(level, name, descr, criteria)
on conflict do nothing;
