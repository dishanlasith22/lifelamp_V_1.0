-- Hand-written demo articles (approved, GLOBAL, English) so the public landing feed has content
-- before the M3 generator runs. Non-sensitive disciplines only. generated_by_model = 'manual-seed'.
insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
  title, summary, body_md, theory_name, discipline, source_refs, confidence, quiz, action_step, dimension_tags,
  status, reviewed_at, generated_by_model, prompt_version)
select v.topic_key, t.feed_type, ag.id, 'any', 'GLOBAL', 'en', 1,
       v.title, v.summary, v.body, v.theory, t.discipline, v.refs::jsonb, 'high', v.quiz::jsonb, v.action,
       v.dims, 'approved', now(), 'manual-seed', 'seed.v1'
from (values
  ('habit_building',
   'Start tiny: the two-minute rule',
   'Big habits fail when the first step is too hard. Make the first step so small it takes two minutes or less.',
   E'When a new habit feels heavy, we skip it. Habit research shows that **the start** is the hardest part, so make the start almost effortless.\n\n**The two-minute rule:** scale any habit down to a version that takes two minutes or less. "Read more" becomes "read one page". "Exercise" becomes "put on my walking shoes".\n\nWhy it works: behaviour happens when motivation, ability and a prompt meet. Making the action tiny raises *ability*, so you need less motivation. Repeating it in the same situation builds an automatic cue–routine link.\n\n**Anchor it.** Attach the tiny habit to something you already do: "After I pour my morning tea, I will read one page."\n\nOnce the tiny version is automatic, let it grow naturally.',
   'Fogg Behavior Model & the two-minute rule (habit formation)',
   '[{"title":"Tiny Habits","author_or_org":"BJ Fogg","year":2019,"type":"book"},{"title":"Atomic Habits","author_or_org":"James Clear","year":2018,"type":"book"}]',
   '[{"q":"What does the two-minute rule ask you to do?","options":["Do a habit for two hours","Shrink the first step to two minutes or less","Wait two minutes before starting"],"answer_index":1,"explain":"Making the start tiny removes the biggest barrier: getting started."},{"q":"Which three things must meet for a behaviour to happen in the Fogg model?","options":["Money, time and luck","Motivation, ability and a prompt","Goals, rewards and punishment"],"answer_index":1,"explain":"B = MAP: motivation, ability and a prompt at the same moment."}]',
   'Pick one habit you want and write its two-minute version, anchored to something you already do every day.',
   array['attitude','skills']),
  ('time_management',
   'Urgent or important? The Eisenhower Matrix',
   'Sort tasks into four boxes so the important work does not get lost behind the urgent noise.',
   E'Many days feel busy but not productive. That is often because **urgent** tasks (they shout for attention) crowd out **important** ones (they move your life forward).\n\nThe Eisenhower Matrix sorts tasks into four boxes:\n\n1. **Urgent + important**: do it now (a deadline today).\n2. **Important, not urgent**: schedule it (learning, health, planning). This box builds your future.\n3. **Urgent, not important**: delegate or limit it (many messages and interruptions).\n4. **Neither**: drop it (mindless scrolling).\n\nThe goal is to spend more time in box 2, so fewer things ever become emergencies in box 1.',
   'Eisenhower Matrix (urgent–important principle)',
   '[{"title":"The 7 Habits of Highly Effective People","author_or_org":"Stephen R. Covey","year":1989,"type":"book"}]',
   '[{"q":"Which box should you protect the most time for?","options":["Urgent + important","Important, not urgent","Urgent, not important"],"answer_index":1,"explain":"Box 2 work (planning, learning, health) prevents future emergencies."}]',
   'Write tomorrow''s tasks and put each one in one of the four boxes. Schedule one box-2 task.',
   array['thinking','skills']),
  ('focus_attention',
   'Focus in 25-minute blocks',
   'The Pomodoro Technique uses short, timed blocks of focus with planned breaks to beat distraction.',
   E'Our attention drifts, especially with a phone nearby. The **Pomodoro Technique** turns focus into small, clear blocks:\n\n1. Choose one task.\n2. Set a timer for **25 minutes** and work only on that task.\n3. When a distraction pops up, write it down and return to the task.\n4. Take a **5-minute break** when the timer rings.\n5. After four blocks, take a longer break (15–30 minutes).\n\nWhy it helps: a fixed, short block makes starting easier, the timer creates gentle urgency, and regular breaks reduce mental fatigue. Counting finished blocks also shows you how long tasks really take.',
   'Pomodoro Technique (time-boxing for attention)',
   '[{"title":"The Pomodoro Technique","author_or_org":"Francesco Cirillo","year":2006,"type":"book"}]',
   '[{"q":"What should you do when a distraction pops up during a block?","options":["Deal with it immediately","Write it down and return to the task","Stop the timer for the day"],"answer_index":1,"explain":"Noting it keeps it safe for later without breaking your focus."}]',
   'Do one 25-minute focus block today with your phone in another room.',
   array['skills','attitude']),
  ('goal_setting',
   'Turn a wish into a SMART goal',
   'Clear, specific goals with a deadline are far more likely to be reached than vague "do your best" wishes.',
   E'Goal-setting research has found that **specific, challenging goals** usually lead to better results than vague intentions, as long as you are committed and get feedback.\n\nA simple way to write such a goal is **SMART**:\n\n- **Specific**: what exactly? ("Learn 300 English words", not "improve English").\n- **Measurable**: how will you count progress?\n- **Achievable**: realistic with your time and resources.\n- **Relevant**: does it matter to you?\n- **Time-bound**: by when?\n\nExample: "I will save a small fixed amount every Friday for 10 weeks" is clear, countable and has a finish line. Check your progress weekly and adjust.',
   'Goal-setting theory (Locke & Latham) and SMART criteria',
   '[{"title":"A Theory of Goal Setting and Task Performance","author_or_org":"Edwin A. Locke & Gary P. Latham","year":1990,"type":"book"},{"title":"There''s a S.M.A.R.T. way to write management''s goals and objectives","author_or_org":"George T. Doran, Management Review","year":1981,"type":"paper"}]',
   '[{"q":"Which goal is SMART?","options":["Get fit","Walk 20 minutes, 5 days a week, for the next month","Do my best at work"],"answer_index":1,"explain":"It is specific, measurable and has a time frame."}]',
   'Rewrite one of your wishes as a SMART goal and set a weekly check-in.',
   array['thinking','attitude'])
) as v(topic_key, title, summary, body, theory, refs, quiz, action, dims)
join taxonomy_topics t on t.topic_key = v.topic_key
cross join (select id from age_groups where key = '18-22') ag
on conflict do nothing;
