-- One starter plan template per age band (Objective 4; refined in M5 and the admin editor).
-- Each template gets one 'now' node and one 'next' node per dimension, plus one 'horizon' node.
insert into plan_templates (age_group_id, life_situation, country, version)
select id, 'any', 'GLOBAL', 1 from age_groups
on conflict do nothing;

insert into plan_template_nodes (template_id, dimension_key, stage, title, description, linked_topic_keys, sort_order)
select pt.id, n.dim, n.stage, jsonb_build_object('en', n.title), jsonb_build_object('en', n.descr), n.topics, n.ord
from plan_templates pt
cross join (values
  ('language','now','Speak with confidence','Practise explaining one idea clearly each week.', array['public_speaking','relationship_communication'], 1),
  ('thinking','now','Think before deciding','Use a simple pros/cons check on one real decision.', array['critical_thinking','decision_making'], 2),
  ('attitude','now','Handle stress calmly','Try one stress-management technique for a week.', array['stress_management','emotional_regulation'], 3),
  ('knowledge','now','Know your money','Track what you spend for two weeks.', array['saving_budgeting','financial_discipline'], 4),
  ('skills','now','Manage your time','Plan tomorrow the evening before, five days in a row.', array['time_management','procrastination'], 5),
  ('values','now','Keep your word','Make one small promise and keep it.', array['habit_building'], 6),
  ('language','next','Listen deeply','Have one conversation where you mostly listen and ask questions.', array['social_skills'], 7),
  ('thinking','next','Set a clear goal','Write one goal using the SMART method.', array['goal_setting'], 8),
  ('attitude','next','Grow from mistakes','Reflect on one mistake and what you learned.', array['self_confidence'], 9),
  ('knowledge','next','Stay safe','Learn the basics of first aid and online safety.', array['first_aid_basics','online_safety'], 10),
  ('skills','next','Learn a new practical skill','Pick one practical skill and practise it weekly.', array['basic_tools_use','cooking'], 11),
  ('values','next','Contribute to others','Help someone in your community this month.', array['civic_duties'], 12),
  ('values','horizon','A balanced, meaningful life','Keep growing across all six dimensions at your own pace.', array[]::text[], 13)
) as n(dim, stage, title, descr, topics, ord)
where not exists (select 1 from plan_template_nodes x where x.template_id = pt.id);
