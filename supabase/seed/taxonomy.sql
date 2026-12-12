-- Topic key taxonomy (Section 7). Fixed, admin-controlled; never created from Gemini output.
-- DECISION: topic labels are seeded in English only; other languages fall back to English until
-- an admin (or the translation tool in M7) fills them in. Category labels below ship en/si/ta.

insert into taxonomy_topics (topic_key, feed_type, discipline, sensitive, country_sensitive, situation_sensitive, min_age, labels, aliases)
select k, ft, d, s, cs, ss, ma, jsonb_build_object('en', l), al
from (values
  -- weakness
  ('anger_management','weakness','psychology',false,false,false,18,'Anger management','{anger_control,temper}'::text[]),
  ('stress_management','weakness','psychology',false,false,false,18,'Stress management','{stress,pressure}'),
  ('anxiety_coping','weakness','mental_health',true,false,false,18,'Coping with anxiety','{anxiety,worry,nervousness}'),
  ('procrastination','weakness','psychology',false,false,false,18,'Beating procrastination','{delaying,putting_off}'),
  ('time_management','weakness','skills',false,false,false,18,'Time management','{time_planning,scheduling}'),
  ('focus_attention','weakness','psychology',false,false,false,18,'Focus & attention','{concentration,distraction}'),
  ('self_confidence','weakness','psychology',false,false,false,18,'Self-confidence','{confidence,self_esteem}'),
  ('public_speaking','weakness','skills',false,false,false,18,'Public speaking','{presentation_skills,stage_fear}'),
  ('social_skills','weakness','psychology',false,false,false,18,'Social skills','{making_friends,shyness}'),
  ('conflict_resolution','weakness','psychology',false,false,false,18,'Resolving conflicts','{arguments,disagreements}'),
  ('peer_pressure','weakness','psychology',false,false,false,18,'Handling peer pressure','{social_pressure}'),
  ('screen_time_balance','weakness','health',false,false,false,18,'Screen-time balance','{phone_addiction,social_media_overuse}'),
  ('sleep_habits','weakness','health',true,false,false,18,'Healthy sleep habits','{sleep,insomnia_habits}'),
  ('healthy_eating','weakness','health',true,false,false,18,'Healthy eating','{nutrition,diet}'),
  ('physical_activity','weakness','health',false,false,false,18,'Physical activity','{exercise,fitness}'),
  ('financial_discipline','weakness','finance',true,false,true,18,'Financial discipline','{overspending,impulse_buying}'),
  ('saving_budgeting','weakness','finance',false,false,true,18,'Saving & budgeting','{budget,saving_money}'),
  ('debt_awareness','weakness','finance',true,true,true,18,'Understanding debt','{loans,debt}'),
  ('scam_awareness','weakness','safety',false,false,false,18,'Spotting scams','{fraud,scams}'),
  ('online_safety','weakness','safety',false,false,false,18,'Staying safe online','{internet_safety}'),
  ('study_skills','weakness','skills',false,false,false,18,'Study skills','{learning_methods}'),
  ('exam_preparation','weakness','skills',false,false,false,18,'Exam preparation','{exams,test_anxiety_prep}'),
  ('critical_thinking','weakness','psychology',false,false,false,18,'Critical thinking','{logic,reasoning}'),
  ('decision_making','weakness','psychology',false,false,false,18,'Decision making','{choices,indecision}'),
  ('goal_setting','weakness','psychology',false,false,false,18,'Goal setting','{goals,planning_goals}'),
  ('habit_building','weakness','psychology',false,false,false,18,'Building good habits','{habits,routine}'),
  ('emotional_regulation','weakness','psychology',false,false,false,18,'Managing emotions','{emotions,mood_control}'),
  ('grief_coping','weakness','mental_health',true,false,false,18,'Coping with grief','{grief,loss,bereavement}'),
  ('loneliness','weakness','mental_health',true,false,false,18,'Dealing with loneliness','{lonely,isolation}'),
  ('relationship_communication','weakness','psychology',false,false,false,18,'Communication in relationships','{relationship_skills}'),
  -- safety / practical
  ('swimming_safety','age_essential','safety',false,false,false,18,'Swimming & water safety','{water_safety,drowning_prevention}'),
  ('electrical_safety','age_essential','safety',false,false,false,18,'Electrical safety','{electric_shock}'),
  ('road_safety','age_essential','safety',false,false,false,18,'Road safety','{traffic_safety}'),
  ('fire_safety','age_essential','safety',false,false,false,18,'Fire safety','{fire_prevention}'),
  ('first_aid_basics','age_essential','safety',true,false,false,18,'First aid basics','{first_aid}'),
  ('food_safety','age_essential','safety',false,false,false,18,'Food safety','{food_hygiene}'),
  ('home_chemical_safety','age_essential','safety',false,false,false,18,'Household chemical safety','{chemical_safety}'),
  ('disaster_preparedness','age_essential','safety',false,true,false,18,'Disaster preparedness','{floods,emergency_kit}'),
  ('cyberbullying_response','age_essential','safety',false,false,false,18,'Responding to cyberbullying','{online_harassment}'),
  ('digital_privacy','age_essential','safety',false,false,false,18,'Digital privacy','{privacy,data_privacy}'),
  -- age_essential
  ('career_exploration','age_essential','skills',false,false,true,18,'Exploring careers','{career_choice}'),
  ('higher_education_paths','age_essential','skills',false,true,false,18,'Higher education paths','{university_options,degrees}'),
  ('first_job_skills','age_essential','skills',false,false,false,18,'First-job skills','{new_job}'),
  ('workplace_rights','age_essential','law',true,true,false,18,'Workplace rights','{labour_rights,employee_rights}'),
  ('tenant_rights','age_essential','law',true,true,false,18,'Tenant rights','{renting_rights}'),
  ('consumer_rights','age_essential','law',false,true,false,18,'Consumer rights','{refunds,warranty}'),
  ('marriage_family_planning','age_essential','psychology',true,false,false,20,'Marriage & family planning','{marriage,family_planning}'),
  ('parenting_basics','age_essential','psychology',false,false,false,18,'Parenting basics','{parenting,raising_children}'),
  ('university_life','age_essential','skills',false,false,false,18,'University life','{campus_life}'),
  ('job_interview_skills','age_essential','skills',false,false,false,18,'Job interview skills','{interviews}'),
  ('workplace_communication','age_essential','skills',false,false,false,18,'Workplace communication','{office_communication}'),
  ('starting_small_business','age_essential','finance',false,true,false,18,'Starting a small business','{small_business,startup}'),
  ('home_buying_renting','age_essential','finance',false,true,false,18,'Buying or renting a home','{housing,rent}'),
  ('retirement_planning','age_essential','finance',true,true,true,25,'Retirement planning','{pension,retirement}'),
  ('elder_health_awareness','age_essential','health',true,false,false,40,'Health awareness for later life','{elder_health,ageing_health}'),
  ('civic_duties','age_essential','law',false,true,false,18,'Civic duties','{voting,citizenship}'),
  ('basic_tax_awareness','age_essential','law',false,true,true,18,'Basic tax awareness','{tax,income_tax}'),
  -- hobby
  ('reading','hobby','skills',false,false,false,18,'Reading','{books}'),
  ('writing','hobby','skills',false,false,false,18,'Writing','{creative_writing}'),
  ('music','hobby','skills',false,false,false,18,'Music','{singing,instruments}'),
  ('drawing_art','hobby','skills',false,false,false,18,'Drawing & art','{painting,sketching}'),
  ('photography','hobby','skills',false,false,false,18,'Photography','{camera}'),
  ('cooking','hobby','skills',false,false,false,18,'Cooking','{recipes,baking}'),
  ('gardening','hobby','skills',false,false,false,18,'Gardening','{plants,home_garden}'),
  ('sports_general','hobby','health',false,false,false,18,'Sports','{sport}'),
  ('cricket','hobby','health',false,false,false,18,'Cricket','{}'),
  ('football','hobby','health',false,false,false,18,'Football','{soccer}'),
  ('chess','hobby','skills',false,false,false,18,'Chess','{}'),
  ('coding_programming','hobby','tech',false,false,false,18,'Coding & programming','{programming,coding}'),
  ('electronics_diy','hobby','tech',false,false,false,18,'Electronics DIY','{arduino,circuits}'),
  ('languages_learning','hobby','skills',false,false,false,18,'Learning languages','{language_learning,english_learning}'),
  ('travel_culture','hobby','world',false,false,false,18,'Travel & culture','{travel}'),
  ('nature_wildlife','hobby','world',false,false,false,18,'Nature & wildlife','{animals,nature}'),
  ('astronomy','hobby','world',false,false,false,18,'Astronomy','{space,stars}'),
  -- tech
  ('ai_literacy','tech','tech',false,false,false,18,'Understanding AI','{artificial_intelligence,chatbots}'),
  ('smartphone_skills','tech','tech',false,false,false,18,'Smartphone skills','{mobile_phone}'),
  ('internet_basics','tech','tech',false,false,false,18,'Internet basics','{web_basics}'),
  ('blockchain_basics','tech','tech',false,false,false,18,'Blockchain basics','{crypto_basics}'),
  ('pi_network_basics','tech','tech',false,false,false,18,'Pi Network basics','{pi_network}'),
  ('cybersecurity_basics','tech','tech',false,false,false,18,'Cybersecurity basics','{passwords,hacking_protection}'),
  ('spreadsheet_skills','tech','tech',false,false,false,18,'Spreadsheet skills','{excel,spreadsheets}'),
  -- practical / vehicles / maintenance / engineering
  ('vehicle_basic_maintenance','hobby','skills',false,false,false,18,'Basic vehicle maintenance','{car_care,vehicle_care}'),
  ('motorcycle_care','hobby','skills',false,false,false,18,'Motorcycle care','{bike_maintenance}'),
  ('safe_driving_habits','age_essential','safety',false,false,false,18,'Safe driving habits','{defensive_driving}'),
  ('vehicle_buying_checklist','hobby','skills',false,false,false,18,'Buying a vehicle: checklist','{buying_car}'),
  ('home_electrical_basics','hobby','safety',false,false,false,18,'Home electrical basics','{home_wiring}'),
  ('plumbing_basics','hobby','skills',false,false,false,18,'Plumbing basics','{leaks,pipes}'),
  ('home_appliance_care','hobby','skills',false,false,false,18,'Home appliance care','{appliances}'),
  ('basic_tools_use','hobby','skills',false,false,false,18,'Using basic tools','{tools,diy}'),
  ('engineering_thinking','hobby','skills',false,false,false,18,'Engineering thinking','{problem_solving_engineering}'),
  ('project_management_basics','hobby','skills',false,false,false,18,'Project management basics','{project_management}'),
  -- world
  ('climate_environment','world','world',false,false,false,18,'Climate & environment','{climate_change,environment}'),
  ('global_economy_basics','world','economics',false,false,false,18,'How the global economy works','{economy,inflation}'),
  ('world_history_lessons','world','world',false,false,false,18,'Lessons from world history','{history}'),
  ('science_discoveries','world','world',false,false,false,18,'Science discoveries','{science}'),
  ('health_public_awareness','world','health',true,false,false,18,'Public health awareness','{public_health,vaccines}'),
  ('human_rights_basics','world','law',false,false,false,18,'Human rights basics','{human_rights}')
) as t(k, ft, d, s, cs, ss, ma, l, al)
on conflict (topic_key) do nothing;

-- Life categories catalog (Section 2A.3). Icons are lucide-react names.
insert into life_categories (key, labels, descriptions, icon, is_free_always, sort_order)
select k, l::jsonb, jsonb_build_object('en', d), i, f, so
from (values
  ('personal_growth', '{"en":"Personal growth","si":"පුද්ගල වර්ධනය","ta":"தனிப்பட்ட வளர்ச்சி"}', 'Lessons on what you are working on, from your chats. Always on and free.', 'Sprout', true, 0),
  ('health', '{"en":"Health","si":"සෞඛ්‍යය","ta":"சுகாதாரம்"}', 'Everyday health habits and when to see a doctor.', 'HeartPulse', false, 1),
  ('mental_wellbeing', '{"en":"Mental wellbeing","si":"මානසික සුවතාව","ta":"மன நலம்"}', 'Stress, emotions, sleep and resilience.', 'Brain', false, 2),
  ('education_study_skills', '{"en":"Study skills","si":"අධ්‍යාපන කුසලතා","ta":"கல்வித் திறன்கள்"}', 'Learn faster, prepare for exams, plan your studies.', 'GraduationCap', false, 3),
  ('financial_literacy', '{"en":"Money & finance","si":"මූල්‍ය සාක්ෂරතාව","ta":"நிதி அறிவு"}', 'Budgeting, saving, debt and avoiding scams.', 'Wallet', false, 4),
  ('career_growth', '{"en":"Career growth","si":"වෘත්තීය වර්ධනය","ta":"தொழில் வளர்ச்சி"}', 'Interviews, workplace skills and growing at work.', 'Briefcase', false, 5),
  ('entrepreneurship', '{"en":"Entrepreneurship","si":"ව්‍යවසායකත්වය","ta":"தொழில்முனைவு"}', 'Starting and running a small business.', 'Rocket', false, 6),
  ('vehicles', '{"en":"Vehicles","si":"වාහන","ta":"வாகனங்கள்"}', 'Car and motorcycle care, buying and safe driving.', 'Car', false, 7),
  ('engineering', '{"en":"Engineering","si":"ඉංජිනේරු","ta":"பொறியியல்"}', 'Engineering thinking, tools and projects.', 'Cog', false, 8),
  ('home_maintenance', '{"en":"Home maintenance","si":"නිවාස නඩත්තුව","ta":"வீட்டு பராமரிப்பு"}', 'Electrical, plumbing and appliance basics.', 'Wrench', false, 9),
  ('technology_digital', '{"en":"Technology & digital","si":"තාක්ෂණය","ta":"தொழில்நுட்பம்"}', 'AI, smartphones, internet and cybersecurity.', 'Cpu', false, 10),
  ('cooking_nutrition', '{"en":"Cooking & nutrition","si":"ආහාර පිසීම සහ පෝෂණය","ta":"சமையல் & ஊட்டச்சத்து"}', 'Healthy food, cooking and food safety.', 'ChefHat', false, 11),
  ('fitness_sports', '{"en":"Fitness & sports","si":"යෝග්‍යතාව සහ ක්‍රීඩා","ta":"உடற்தகுதி & விளையாட்டு"}', 'Exercise, sports and active living.', 'Dumbbell', false, 12),
  ('relationships_family', '{"en":"Relationships & family","si":"සබඳතා සහ පවුල","ta":"உறவுகள் & குடும்பம்"}', 'Communication, conflict and family life.', 'Users', false, 13),
  ('parenting', '{"en":"Parenting","si":"දෙමාපිය භූමිකාව","ta":"பெற்றோர் வளர்ப்பு"}', 'Raising children with care and confidence.', 'Baby', false, 14),
  ('law_rights', '{"en":"Law & your rights","si":"නීතිය සහ ඔබේ අයිතිවාසිකම්","ta":"சட்டம் & உரிமைகள்"}', 'Workplace, tenant, consumer and civic rights.', 'Scale', false, 15),
  ('agriculture_gardening', '{"en":"Agriculture & gardening","si":"කෘෂිකර්මය සහ වගාව","ta":"விவசாயம் & தோட்டக்கலை"}', 'Growing food and plants.', 'Leaf', false, 16),
  ('language_communication', '{"en":"Language & communication","si":"භාෂාව සහ සන්නිවේදනය","ta":"மொழி & தொடர்பாடல்"}', 'Speaking, writing and learning languages.', 'MessageSquareText', false, 17),
  ('arts_creativity', '{"en":"Arts & creativity","si":"කලාව සහ නිර්මාණශීලීත්වය","ta":"கலை & படைப்பாற்றல்"}', 'Drawing, music, photography and writing.', 'Palette', false, 18),
  ('travel_culture', '{"en":"Travel & culture","si":"සංචාරය සහ සංස්කෘතිය","ta":"பயணம் & கலாச்சாரம்"}', 'Places, people and cultures of the world.', 'Plane', false, 19),
  ('safety_first_aid', '{"en":"Safety & first aid","si":"ආරක්ෂාව සහ ප්‍රථමාධාර","ta":"பாதுகாப்பு & முதலுதவி"}', 'Staying safe at home, on the road and online.', 'ShieldPlus', false, 20),
  ('environment', '{"en":"Environment","si":"පරිසරය","ta":"சுற்றுச்சூழல்"}', 'Climate, nature and caring for the planet.', 'Globe2', false, 21),
  ('retirement_ageing', '{"en":"Retirement & ageing well","si":"විශ්‍රාම දිවිය","ta":"ஓய்வு & ஆரோக்கிய முதுமை"}', 'Planning retirement and healthy later life.', 'Armchair', false, 22),
  ('world_knowledge', '{"en":"World & science","si":"ලෝකය සහ විද්‍යාව","ta":"உலகம் & அறிவியல்"}', 'History, economy, science and human rights explained.', 'Telescope', false, 23)
) as t(k, l, d, i, f, so)
on conflict (key) do nothing;

-- Topic lists ("sessions") per category, in learning order.
insert into category_topics (category_id, topic_key, sort_order)
select c.id, t.topic_key, t.ord
from (values
  ('health', array['physical_activity','healthy_eating','sleep_habits','screen_time_balance','health_public_awareness','elder_health_awareness']),
  ('mental_wellbeing', array['stress_management','emotional_regulation','anxiety_coping','sleep_habits','loneliness','grief_coping','self_confidence']),
  ('education_study_skills', array['study_skills','exam_preparation','focus_attention','time_management','procrastination','university_life','higher_education_paths']),
  ('financial_literacy', array['saving_budgeting','financial_discipline','debt_awareness','scam_awareness','basic_tax_awareness','home_buying_renting']),
  ('career_growth', array['career_exploration','job_interview_skills','first_job_skills','workplace_communication','public_speaking','workplace_rights','project_management_basics']),
  ('entrepreneurship', array['starting_small_business','saving_budgeting','decision_making','goal_setting','basic_tax_awareness']),
  ('vehicles', array['vehicle_basic_maintenance','motorcycle_care','safe_driving_habits','road_safety','vehicle_buying_checklist']),
  ('engineering', array['engineering_thinking','basic_tools_use','electronics_diy','project_management_basics','electrical_safety']),
  ('home_maintenance', array['home_electrical_basics','plumbing_basics','home_appliance_care','basic_tools_use','home_chemical_safety','fire_safety']),
  ('technology_digital', array['ai_literacy','smartphone_skills','internet_basics','cybersecurity_basics','digital_privacy','spreadsheet_skills','coding_programming','blockchain_basics','pi_network_basics']),
  ('cooking_nutrition', array['cooking','healthy_eating','food_safety']),
  ('fitness_sports', array['physical_activity','sports_general','cricket','football','swimming_safety']),
  ('relationships_family', array['relationship_communication','conflict_resolution','social_skills','marriage_family_planning','peer_pressure']),
  ('parenting', array['parenting_basics','relationship_communication','screen_time_balance','first_aid_basics']),
  ('law_rights', array['workplace_rights','tenant_rights','consumer_rights','civic_duties','human_rights_basics']),
  ('agriculture_gardening', array['gardening','climate_environment']),
  ('language_communication', array['languages_learning','public_speaking','writing','reading','relationship_communication']),
  ('arts_creativity', array['drawing_art','music','photography','writing']),
  ('travel_culture', array['travel_culture','world_history_lessons','nature_wildlife']),
  ('safety_first_aid', array['first_aid_basics','fire_safety','road_safety','swimming_safety','electrical_safety','disaster_preparedness','online_safety','cyberbullying_response']),
  ('environment', array['climate_environment','nature_wildlife','disaster_preparedness']),
  ('retirement_ageing', array['retirement_planning','elder_health_awareness','scam_awareness','physical_activity']),
  ('world_knowledge', array['global_economy_basics','world_history_lessons','science_discoveries','astronomy','human_rights_basics','critical_thinking'])
) as v(cat_key, topics)
join life_categories c on c.key = v.cat_key
cross join lateral unnest(v.topics) with ordinality as t(topic_key, ord)
on conflict do nothing;

-- personal_growth holds every weakness key (detected in chat).
insert into category_topics (category_id, topic_key, sort_order)
select c.id, t.topic_key, row_number() over (order by t.topic_key)
from life_categories c, taxonomy_topics t
where c.key = 'personal_growth' and t.feed_type = 'weakness'
on conflict do nothing;

-- Audience rules (Section 2A.3). Rerunnable: delete seeded rules first, then insert.
delete from category_audience_rules;
insert into category_audience_rules (category_id, age_group_id, life_situation, field_id, mode, priority)
select c.id, ag.id, v.situation, f.id, v.mode, v.priority
from (values
  ('retirement_ageing', '55-64', null, null, 'recommended', 10),
  ('retirement_ageing', '65+', null, null, 'recommended', 10),
  ('parenting', '18-22', null, null, 'hidden', 5),
  ('education_study_skills', null, 'studying', null, 'recommended', 10),
  ('education_study_skills', null, 'studying_and_working', null, 'recommended', 10),
  ('career_growth', null, 'working', null, 'recommended', 10),
  ('career_growth', null, 'job_seeking', null, 'recommended', 10),
  ('career_growth', null, 'studying_and_working', null, 'recommended', 10),
  ('entrepreneurship', null, 'self_employed', null, 'recommended', 10),
  ('home_maintenance', null, 'homemaker', null, 'recommended', 10),
  ('health', '45-54', null, null, 'recommended', 10),
  ('health', '55-64', null, null, 'recommended', 10),
  ('health', '65+', null, null, 'recommended', 10),
  ('financial_literacy', null, null, null, 'recommended', 1),
  ('engineering', null, null, 'engineering', 'recommended', 10),
  ('technology_digital', null, null, 'it_software', 'recommended', 10),
  ('vehicles', null, null, 'transport_driving', 'recommended', 10),
  ('agriculture_gardening', null, null, 'agriculture', 'recommended', 10),
  ('law_rights', null, null, 'law', 'recommended', 10),
  ('cooking_nutrition', null, null, 'hospitality_tourism', 'recommended', 10)
) as v(cat_key, band_key, situation, field_key, mode, priority)
join life_categories c on c.key = v.cat_key
left join age_groups ag on ag.key = v.band_key
left join fields f on f.key = v.field_key;
