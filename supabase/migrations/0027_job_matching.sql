-- 0027: My Stars job matching (admin decision, Dec 2026).
-- job_profiles: the jobs users are matched with (seeded; admins add more by hand or with AI, AI ones start as drafts).
-- user_life_traits: "real life" traits and work likes the companion chat picks up (same Gemini call, no extra cost),
--   e.g. "I like work done with my hands". Shown, muted and deleted in "What LifeLamp knows about me".
-- user_job_targets: the job a user chose to prepare for ("Prepare me for this job").
-- Gap lessons from jobs are growth keys with source 'job'.
-- PRIVACY: owner-only; nothing here holds a birth date, time or place; deleted with the account.

create table if not exists job_profiles (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,59}$'),
  labels jsonb not null,                          -- {"en": ..., "si": ..., "ta": ...}
  traits jsonb not null,                          -- {"patience": 3, ...}: needed traits (TRAIT_KEYS) with weight 1..3
  fields text[] not null default '{}',            -- kinds of work from careerConfig.js GRAHA_FIELDS
  work_styles text[] not null default '{}',       -- hands_on, people, numbers, computers, creative, caring, outdoors,
                                                  -- travel, research, leading (matched with what the chat learned)
  status text not null default 'active' check (status in ('active', 'draft', 'inactive')),
  source text not null default 'seed' check (source in ('seed', 'admin', 'ai')),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists job_profiles_status on job_profiles (status, sort_order);
drop trigger if exists trg_job_profiles_updated on job_profiles;
create trigger trg_job_profiles_updated before update on job_profiles
  for each row execute function set_updated_at();

create table if not exists user_life_traits (
  user_id uuid not null references users(id) on delete cascade,
  trait text not null,                            -- a work style or a TRAIT_KEYS key
  value smallint not null check (value between -2 and 2),  -- -2 strong dislike / very weak .. 2 strong like / strong
  strength int not null default 1,                -- how many times the chat noticed it
  muted boolean not null default false,           -- "don't track this"
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  primary key (user_id, trait)
);

create table if not exists user_job_targets (
  user_id uuid primary key references users(id) on delete cascade,
  job_key text not null references job_profiles(key) on delete cascade,
  created_at timestamptz not null default now()
);

alter table user_growth_keys drop constraint if exists user_growth_keys_source_check;
alter table user_growth_keys add constraint user_growth_keys_source_check check (source in ('chat', 'stars', 'job'));

-- The chat noticed a real-life trait: same direction → stronger (value moves toward the new one), the other
-- direction → starts again. Muted traits are never changed.
create or replace function record_life_trait(p_user uuid, p_trait text, p_value smallint)
returns boolean language plpgsql as $$
begin
  if p_value = 0 or p_value < -2 or p_value > 2 then return false; end if;
  insert into user_life_traits (user_id, trait, value) values (p_user, p_trait, p_value)
  on conflict (user_id, trait) do update
    set value = case when sign(user_life_traits.value) = sign(excluded.value)
                     then case when abs(excluded.value) > abs(user_life_traits.value) then excluded.value
                               else user_life_traits.value end
                     else excluded.value end,
        strength = case when sign(user_life_traits.value) = sign(excluded.value)
                        then user_life_traits.strength + 1 else 1 end,
        last_detected_at = now()
  where not user_life_traits.muted;
  return found;
end $$;

-- Make the 'job' growth keys match p_topics (same rules as the 'stars' keys in save_horoscope_traits):
-- job keys no longer wanted go (muted ones stay), new ones come as weakness keys (active topics only, only when
-- auto-tagging is on, never over a muted, chat or stars key). Returns how many were added.
create or replace function save_job_growth_keys(p_user uuid, p_topics text[])
returns int language plpgsql as $$
declare v_added int := 0; v_auto boolean;
begin
  delete from user_growth_keys
   where user_id = p_user and source = 'job' and not muted
     and not (topic_key = any(coalesce(p_topics, '{}')));
  select auto_tagging_enabled into v_auto from users where id = p_user;
  if coalesce(v_auto, false) then
    insert into user_growth_keys (user_id, topic_key, signal, source)
    select p_user, t.topic_key, 'weakness', 'job'
      from taxonomy_topics t
     where t.topic_key = any(coalesce(p_topics, '{}')) and t.active
    on conflict (user_id, topic_key) do update
      set deleted_at = null, signal = 'weakness', source = 'job', strength = 1,
          first_detected_at = now(), last_detected_at = now(), next_drip_at = now()
    where user_growth_keys.deleted_at is not null and not user_growth_keys.muted;
    get diagnostics v_added = row_count;
  end if;
  return v_added;
end $$;

-- Job matching lives on the chart: deleting the chart removes its job lessons and the chosen job.
create or replace function drop_job_keys_with_chart() returns trigger
language plpgsql as $$
begin
  delete from user_growth_keys where user_id = old.user_id and source = 'job' and not muted;
  delete from user_job_targets where user_id = old.user_id;
  return old;
end $$;
drop trigger if exists trg_horoscope_charts_drop_job_keys on horoscope_charts;
create trigger trg_horoscope_charts_drop_job_keys after delete on horoscope_charts
  for each row execute function drop_job_keys_with_chart();

-- Account deletion (users.deleted_at set): the chat-learned traits and the chosen job go too.
create or replace function drop_job_data_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from user_life_traits where user_id = new.id;
    delete from user_job_targets where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_job_data on users;
create trigger trg_users_drop_job_data after update of deleted_at on users
  for each row execute function drop_job_data_on_delete();

-- Feed limits for job gap lessons (admin, Settings → My Stars).
insert into app_settings (key, value) values
  ('job_gap_lessons_target', '3'::jsonb),
  ('job_gap_lessons_auto', '2'::jsonb)
on conflict (key) do nothing;

insert into job_profiles (key, labels, traits, fields, work_styles, sort_order) values
  ('software_developer', '{"en": "Software developer", "si": "මෘදුකාංග සංවර්ධක", "ta": "மென்பொருள் உருவாக்குநர்"}'::jsonb, '{"intelligence": 3, "focus": 3, "learning": 2, "skill": 2, "discipline": 1}'::jsonb, '{it,technology}', '{computers,research}', 10),
  ('data_analyst', '{"en": "Data analyst", "si": "දත්ත විශ්ලේෂක", "ta": "தரவு ஆய்வாளர்"}'::jsonb, '{"intelligence": 3, "focus": 3, "learning": 2, "discipline": 1}'::jsonb, '{it,research}', '{numbers,computers}', 20),
  ('it_support', '{"en": "IT support technician", "si": "IT සහාය තාක්ෂණවේදී", "ta": "IT ஆதரவு தொழில்நுட்பவியலாளர்"}'::jsonb, '{"skill": 3, "patience": 2, "gentle_speech": 1, "learning": 1}'::jsonb, '{it,technology}', '{computers,hands_on,people}', 30),
  ('web_designer', '{"en": "Web / app designer", "si": "වෙබ් / ඇප් නිර්මාණකරු", "ta": "இணைய / செயலி வடிவமைப்பாளர்"}'::jsonb, '{"creativity": 2, "skill": 2, "focus": 2, "learning": 1}'::jsonb, '{it,arts}', '{computers,creative}', 40),
  ('cyber_security', '{"en": "Cyber security specialist", "si": "සයිබර් ආරක්ෂණ විශේෂඥ", "ta": "சைபர் பாதுகாப்பு நிபுணர்"}'::jsonb, '{"intelligence": 3, "focus": 3, "honesty": 2, "learning": 2}'::jsonb, '{it,technology,police}', '{computers,research}', 50),
  ('graphic_designer', '{"en": "Graphic designer", "si": "ග්‍රැෆික් නිර්මාණකරු", "ta": "வரைகலை வடிவமைப்பாளர்"}'::jsonb, '{"creativity": 3, "focus": 2, "open_mind": 1, "skill": 1}'::jsonb, '{arts,media,it}', '{creative,computers}', 60),
  ('accountant', '{"en": "Accountant", "si": "ගණකාධිකාරී", "ta": "கணக்காளர்"}'::jsonb, '{"focus": 3, "honesty": 3, "discipline": 2, "intelligence": 1, "money": 1}'::jsonb, '{accounting,banking}', '{numbers}', 70),
  ('bank_officer', '{"en": "Bank officer", "si": "බැංකු නිලධාරී", "ta": "வங்கி அதிகாரி"}'::jsonb, '{"honesty": 3, "discipline": 2, "money": 2, "gentle_speech": 1, "responsibility": 1}'::jsonb, '{banking,accounting}', '{numbers,people}', 80),
  ('economist', '{"en": "Economist / financial analyst", "si": "ආර්ථික විද්‍යාඥ / මූල්‍ය විශ්ලේෂක", "ta": "பொருளாதார நிபுணர் / நிதி ஆய்வாளர்"}'::jsonb, '{"intelligence": 3, "focus": 2, "money": 2, "learning": 2}'::jsonb, '{banking,research}', '{numbers,research}', 90),
  ('insurance_agent', '{"en": "Insurance agent", "si": "රක්ෂණ නියෝජිත", "ta": "காப்பீட்டு முகவர்"}'::jsonb, '{"speech": 3, "outgoing": 2, "hard_work": 2, "business": 1}'::jsonb, '{banking,trade}', '{people,travel}', 100),
  ('teacher', '{"en": "School teacher", "si": "පාසල් ගුරුවරයා", "ta": "பள்ளி ஆசிரியர்"}'::jsonb, '{"patience": 3, "speech": 2, "kindness": 2, "learning": 1, "responsibility": 1}'::jsonb, '{teaching}', '{people,caring}', 110),
  ('preschool_teacher', '{"en": "Preschool teacher", "si": "පෙර පාසල් ගුරු", "ta": "பாலர் பள்ளி ஆசிரியர்"}'::jsonb, '{"patience": 3, "kindness": 3, "gentle_speech": 2, "creativity": 1}'::jsonb, '{teaching}', '{caring,creative,people}', 120),
  ('university_lecturer', '{"en": "University lecturer", "si": "විශ්වවිද්‍යාල කථිකාචාර්ය", "ta": "பல்கலைக்கழக விரிவுரையாளர்"}'::jsonb, '{"intelligence": 3, "learning": 3, "speech": 2, "focus": 1}'::jsonb, '{teaching,research}', '{research,people}', 130),
  ('librarian', '{"en": "Librarian", "si": "පුස්තකාලයාධිපති", "ta": "நூலகர்"}'::jsonb, '{"discipline": 2, "learning": 2, "patience": 2, "focus": 1}'::jsonb, '{teaching,government}', '{research}', 140),
  ('nurse', '{"en": "Nurse", "si": "හෙද නිලධාරී", "ta": "செவிலியர்"}'::jsonb, '{"kindness": 3, "patience": 2, "service": 2, "emotional_balance": 2, "discipline": 1}'::jsonb, '{nursing,public_service}', '{caring,people}', 150),
  ('doctor', '{"en": "Medical doctor", "si": "වෛද්‍යවරයා", "ta": "மருத்துவர்"}'::jsonb, '{"intelligence": 3, "responsibility": 3, "learning": 2, "emotional_balance": 2, "kindness": 1}'::jsonb, '{nursing,surgery,research}', '{caring,research}', 160),
  ('surgeon', '{"en": "Surgeon", "si": "ශල්‍ය වෛද්‍යවරයා", "ta": "அறுவை சிகிச்சை நிபுணர்"}'::jsonb, '{"focus": 3, "skill": 3, "courage": 2, "emotional_balance": 2}'::jsonb, '{surgery}', '{hands_on,caring}', 170),
  ('pharmacist', '{"en": "Pharmacist", "si": "ඖෂධවේදී", "ta": "மருந்தாளர்"}'::jsonb, '{"focus": 3, "honesty": 2, "learning": 2, "responsibility": 1}'::jsonb, '{nursing,research}', '{caring,research}', 180),
  ('lab_technician', '{"en": "Laboratory technician", "si": "රසායනාගාර තාක්ෂණවේදී", "ta": "ஆய்வக தொழில்நுட்பவியலாளர்"}'::jsonb, '{"focus": 3, "discipline": 2, "skill": 2, "honesty": 1}'::jsonb, '{research,nursing}', '{research,hands_on}', 190),
  ('veterinarian', '{"en": "Veterinarian", "si": "පශු වෛද්‍ය", "ta": "கால்நடை மருத்துவர்"}'::jsonb, '{"kindness": 2, "intelligence": 2, "skill": 2, "courage": 1}'::jsonb, '{nursing,research}', '{caring,hands_on}', 200),
  ('caregiver', '{"en": "Caregiver (elders / sick)", "si": "රැකබලා ගන්නා (වැඩිහිටි / රෝගී)", "ta": "பராமரிப்பாளர் (முதியோர் / நோயாளர்)"}'::jsonb, '{"kindness": 3, "patience": 3, "service": 2, "family": 1}'::jsonb, '{nursing,public_service}', '{caring}', 210),
  ('counsellor', '{"en": "Counsellor", "si": "උපදේශක", "ta": "ஆலோசகர்"}'::jsonb, '{"kindness": 3, "patience": 3, "gentle_speech": 2, "open_mind": 2, "trust": 1}'::jsonb, '{counselling}', '{caring,people}', 220),
  ('social_worker', '{"en": "Social worker", "si": "සමාජ සේවක", "ta": "சமூக சேவகர்"}'::jsonb, '{"kindness": 3, "service": 3, "patience": 2, "social": 1}'::jsonb, '{public_service,counselling}', '{caring,people}', 230),
  ('lawyer', '{"en": "Lawyer", "si": "නීතිඥ", "ta": "வழக்கறிஞர்"}'::jsonb, '{"speech": 3, "intelligence": 2, "confidence": 2, "honesty": 1, "learning": 1}'::jsonb, '{law}', '{people,research}', 240),
  ('police_officer', '{"en": "Police officer", "si": "පොලිස් නිලධාරී", "ta": "காவல்துறை அதிகாரி"}'::jsonb, '{"courage": 3, "discipline": 2, "obedience": 2, "responsibility": 2, "honesty": 1}'::jsonb, '{police,public_service}', '{outdoors,people}', 250),
  ('soldier', '{"en": "Soldier (armed forces)", "si": "හමුදා සෙබළා", "ta": "இராணுவ வீரர்"}'::jsonb, '{"courage": 3, "discipline": 3, "obedience": 2, "loyalty": 2, "hard_work": 1}'::jsonb, '{military}', '{outdoors,hands_on}', 260),
  ('security_officer', '{"en": "Security officer", "si": "ආරක්ෂක නිලධාරී", "ta": "பாதுகாப்பு அதிகாரி"}'::jsonb, '{"courage": 2, "discipline": 2, "obedience": 2, "loyalty": 2}'::jsonb, '{police,labour}', '{outdoors}', 270),
  ('firefighter', '{"en": "Firefighter", "si": "ගිනි නිවන භටයා", "ta": "தீயணைப்பு வீரர்"}'::jsonb, '{"courage": 3, "teamwork": 2, "hard_work": 2, "service": 1}'::jsonb, '{public_service,police}', '{outdoors,hands_on}', 280),
  ('government_officer', '{"en": "Government officer (administration)", "si": "රජයේ නිලධාරී (පරිපාලන)", "ta": "அரசு அதிகாரி (நிர்வாகம்)"}'::jsonb, '{"discipline": 2, "responsibility": 2, "obedience": 2, "honesty": 2, "job_stability": 2}'::jsonb, '{government,administration}', '{people}', 290),
  ('clerk', '{"en": "Office clerk", "si": "කාර්යාල ලිපිකරු", "ta": "அலுவலக எழுத்தர்"}'::jsonb, '{"discipline": 3, "focus": 2, "obedience": 2, "job_stability": 2}'::jsonb, '{administration,government}', '{computers}', 300),
  ('diplomat', '{"en": "Diplomat / foreign service officer", "si": "රාජ්‍ය තාන්ත්‍රික නිලධාරී", "ta": "தூதரக அதிகாரி"}'::jsonb, '{"gentle_speech": 3, "intelligence": 2, "open_mind": 2, "peaceful": 2}'::jsonb, '{government,foreign}', '{travel,people}', 310),
  ('politician', '{"en": "Politician / community leader", "si": "දේශපාලනඥ / ප්‍රජා නායක", "ta": "அரசியல்வாதி / சமூகத் தலைவர்"}'::jsonb, '{"leadership": 3, "speech": 3, "confidence": 2, "social": 2}'::jsonb, '{government,administration}', '{leading,people}', 320),
  ('manager', '{"en": "Manager", "si": "කළමනාකරු", "ta": "மேலாளர்"}'::jsonb, '{"leadership": 3, "responsibility": 2, "speech": 2, "teamwork": 1, "discipline": 1}'::jsonb, '{administration,trade}', '{leading,people}', 330),
  ('hr_officer', '{"en": "Human resources officer", "si": "මානව සම්පත් නිලධාරී", "ta": "மனிதவள அதிகாரி"}'::jsonb, '{"gentle_speech": 2, "open_mind": 2, "social": 2, "honesty": 2}'::jsonb, '{administration,counselling}', '{people}', 340),
  ('civil_engineer', '{"en": "Civil engineer", "si": "සිවිල් ඉංජිනේරු", "ta": "சிவில் பொறியாளர்"}'::jsonb, '{"intelligence": 2, "skill": 2, "responsibility": 2, "focus": 1, "leadership": 1}'::jsonb, '{engineering,construction}', '{outdoors,numbers}', 350),
  ('electrical_engineer', '{"en": "Electrical engineer", "si": "විදුලි ඉංජිනේරු", "ta": "மின் பொறியாளர்"}'::jsonb, '{"intelligence": 3, "focus": 2, "skill": 2, "learning": 1}'::jsonb, '{engineering,technology}', '{hands_on,numbers}', 360),
  ('mechanical_engineer', '{"en": "Mechanical engineer", "si": "යාන්ත්‍රික ඉංජිනේරු", "ta": "இயந்திரப் பொறியாளர்"}'::jsonb, '{"skill": 3, "intelligence": 2, "focus": 2, "learning": 1}'::jsonb, '{engineering,factory}', '{hands_on,numbers}', 370),
  ('architect', '{"en": "Architect", "si": "ගෘහ නිර්මාණ ශිල්පී", "ta": "கட்டடக் கலைஞர்"}'::jsonb, '{"creativity": 3, "intelligence": 2, "focus": 2, "skill": 1}'::jsonb, '{construction,arts,engineering}', '{creative,numbers}', 380),
  ('quantity_surveyor', '{"en": "Quantity surveyor", "si": "ප්‍රමාණ සමීක්ෂක", "ta": "அளவு மதிப்பீட்டாளர்"}'::jsonb, '{"focus": 3, "honesty": 2, "intelligence": 2, "discipline": 1}'::jsonb, '{construction,accounting}', '{numbers}', 390),
  ('electrician', '{"en": "Electrician", "si": "විදුලි කාර්මිකයා", "ta": "மின்சாரத் தொழிலாளி"}'::jsonb, '{"skill": 3, "focus": 2, "responsibility": 2, "hard_work": 1}'::jsonb, '{engineering,construction,labour}', '{hands_on}', 400),
  ('mechanic', '{"en": "Vehicle mechanic", "si": "වාහන කාර්මිකයා", "ta": "வாகன இயந்திரவியலாளர்"}'::jsonb, '{"skill": 3, "patience": 2, "hard_work": 2, "focus": 1}'::jsonb, '{engineering,labour}', '{hands_on}', 410),
  ('electronics_tech', '{"en": "Electronics / phone repair technician", "si": "ඉලෙක්ට්‍රොනික / දුරකථන අලුත්වැඩියා කාර්මිකයා", "ta": "மின்னணு / தொலைபேசி பழுதுபார்ப்பவர்"}'::jsonb, '{"skill": 3, "focus": 2, "patience": 2, "independence": 1}'::jsonb, '{technology,trade}', '{hands_on,computers}', 420),
  ('plumber', '{"en": "Plumber", "si": "බට කාර්මිකයා", "ta": "குழாய்த் தொழிலாளி"}'::jsonb, '{"skill": 3, "hard_work": 2, "patience": 1}'::jsonb, '{construction,labour}', '{hands_on,outdoors}', 430),
  ('carpenter', '{"en": "Carpenter", "si": "වඩු කාර්මිකයා", "ta": "தச்சர்"}'::jsonb, '{"skill": 3, "patience": 2, "hard_work": 2, "creativity": 1}'::jsonb, '{construction,labour}', '{hands_on,creative}', 440),
  ('mason', '{"en": "Mason / builder", "si": "මේසන් බාස්", "ta": "கொத்தனார்"}'::jsonb, '{"hard_work": 3, "skill": 2, "teamwork": 1, "discipline": 1}'::jsonb, '{construction,labour}', '{hands_on,outdoors}', 450),
  ('factory_worker', '{"en": "Factory production worker", "si": "කම්හල් නිෂ්පාදන සේවකයා", "ta": "தொழிற்சாலை உற்பத்தித் தொழிலாளி"}'::jsonb, '{"hard_work": 3, "discipline": 2, "obedience": 2, "teamwork": 1, "job_stability": 1}'::jsonb, '{factory,labour}', '{hands_on}', 460),
  ('machine_operator', '{"en": "Machine operator", "si": "යන්ත්‍ර ක්‍රියාකරු", "ta": "இயந்திர இயக்குநர்"}'::jsonb, '{"focus": 3, "discipline": 2, "skill": 2, "responsibility": 1}'::jsonb, '{factory,engineering}', '{hands_on}', 470),
  ('miner', '{"en": "Mining / gem worker", "si": "පතල් / මැණික් සේවකයා", "ta": "சுரங்க / இரத்தினத் தொழிலாளி"}'::jsonb, '{"hard_work": 3, "courage": 2, "patience": 2}'::jsonb, '{minerals,labour}', '{hands_on,outdoors}', 480),
  ('oil_gas_technician', '{"en": "Oil and gas technician", "si": "තෙල් සහ ගෑස් තාක්ෂණවේදී", "ta": "எண்ணெய் மற்றும் எரிவாயு தொழில்நுட்பவியலாளர்"}'::jsonb, '{"skill": 2, "discipline": 2, "hard_work": 2, "courage": 1}'::jsonb, '{oil,engineering,foreign}', '{hands_on,travel}', 490),
  ('driver', '{"en": "Driver", "si": "රියදුරු", "ta": "ஓட்டுநர்"}'::jsonb, '{"focus": 3, "responsibility": 2, "patience": 2, "discipline": 1}'::jsonb, '{labour,public_service}', '{travel,outdoors}', 500),
  ('delivery_rider', '{"en": "Delivery rider", "si": "බෙදාහැරීම් රියදුරු", "ta": "டெலிவரி ஓட்டுநர்"}'::jsonb, '{"hard_work": 2, "responsibility": 2, "independence": 1, "focus": 1}'::jsonb, '{trade,labour}', '{travel,outdoors}', 510),
  ('pilot', '{"en": "Pilot", "si": "ගුවන් නියමුවා", "ta": "விமானி"}'::jsonb, '{"focus": 3, "courage": 2, "discipline": 2, "emotional_balance": 2, "responsibility": 1}'::jsonb, '{technology,foreign}', '{travel}', 520),
  ('ship_crew', '{"en": "Seafarer / ship crew", "si": "නාවික සේවකයා", "ta": "கப்பல் பணியாளர்"}'::jsonb, '{"courage": 2, "hard_work": 2, "discipline": 2, "travel": 2}'::jsonb, '{foreign,labour}', '{travel,outdoors,hands_on}', 530),
  ('foreign_worker', '{"en": "Overseas worker", "si": "විදේශ රැකියා", "ta": "வெளிநாட்டுப் பணியாளர்"}'::jsonb, '{"hard_work": 3, "patience": 2, "courage": 2, "travel": 2, "family": 1}'::jsonb, '{foreign,labour}', '{travel,hands_on}', 540),
  ('farmer', '{"en": "Farmer", "si": "ගොවියා", "ta": "விவசாயி"}'::jsonb, '{"hard_work": 3, "patience": 2, "independence": 1, "discipline": 1}'::jsonb, '{food,labour}', '{outdoors,hands_on}', 550),
  ('chef', '{"en": "Chef / cook", "si": "සූපවේදියා", "ta": "சமையல் கலைஞர்"}'::jsonb, '{"creativity": 2, "skill": 2, "hard_work": 2, "focus": 1, "teamwork": 1}'::jsonb, '{food,entertainment}', '{hands_on,creative}', 560),
  ('hotel_staff', '{"en": "Hotel and tourism staff", "si": "හෝටල් සහ සංචාරක සේවක", "ta": "ஹோட்டல் மற்றும் சுற்றுலா ஊழியர்"}'::jsonb, '{"gentle_speech": 3, "social": 2, "patience": 2, "service": 2}'::jsonb, '{food,entertainment,foreign}', '{people,travel}', 570),
  ('tour_guide', '{"en": "Tour guide", "si": "සංචාරක මාර්ගෝපදේශක", "ta": "சுற்றுலா வழிகாட்டி"}'::jsonb, '{"speech": 3, "outgoing": 2, "social": 2, "travel": 2}'::jsonb, '{entertainment,foreign}', '{travel,people,outdoors}', 580),
  ('salesperson', '{"en": "Salesperson", "si": "විකුණුම් නියෝජිත", "ta": "விற்பனையாளர்"}'::jsonb, '{"speech": 3, "confidence": 2, "outgoing": 2, "business": 2}'::jsonb, '{trade}', '{people}', 590),
  ('shop_owner', '{"en": "Shop owner", "si": "වෙළඳසැල් හිමිකරු", "ta": "கடை உரிமையாளர்"}'::jsonb, '{"business": 3, "money": 2, "independence": 2, "social": 1, "hard_work": 1}'::jsonb, '{trade}', '{people,numbers}', 600),
  ('entrepreneur', '{"en": "Entrepreneur (own business)", "si": "ව්‍යවසායකයා (ස්වයං ව්‍යාපාර)", "ta": "தொழில்முனைவோர் (சொந்த வணிகம்)"}'::jsonb, '{"business": 3, "courage": 2, "independence": 2, "leadership": 2, "confidence": 1}'::jsonb, '{trade,banking}', '{leading}', 610),
  ('marketing_officer', '{"en": "Marketing officer", "si": "අලෙවිකරණ නිලධාරී", "ta": "சந்தைப்படுத்தல் அதிகாரி"}'::jsonb, '{"creativity": 2, "speech": 2, "business": 2, "social": 1}'::jsonb, '{trade,media}', '{people,creative}', 620),
  ('real_estate_agent', '{"en": "Real estate agent", "si": "ඉඩම් සහ නිවාස නියෝජිත", "ta": "மனை விற்பனை முகவர்"}'::jsonb, '{"business": 3, "speech": 2, "outgoing": 2, "trust": 1}'::jsonb, '{trade,construction}', '{people,travel}', 630),
  ('call_centre', '{"en": "Call centre agent", "si": "ඇමතුම් මධ්‍යස්ථාන නියෝජිත", "ta": "அழைப்பு மைய முகவர்"}'::jsonb, '{"gentle_speech": 3, "patience": 3, "emotional_balance": 2}'::jsonb, '{trade,technology}', '{people,computers}', 640),
  ('event_planner', '{"en": "Event planner", "si": "උත්සව සංවිධායක", "ta": "நிகழ்வு ஏற்பாட்டாளர்"}'::jsonb, '{"leadership": 2, "creativity": 2, "social": 2, "responsibility": 1}'::jsonb, '{entertainment,trade}', '{people,creative}', 650),
  ('journalist', '{"en": "Journalist", "si": "මාධ්‍යවේදී", "ta": "ஊடகவியலாளர்"}'::jsonb, '{"speech": 2, "courage": 2, "learning": 2, "outgoing": 2, "honesty": 1}'::jsonb, '{media}', '{people,travel,research}', 660),
  ('tv_presenter', '{"en": "TV / radio presenter", "si": "රූපවාහිනී / ගුවන් විදුලි නිවේදක", "ta": "தொலைக்காட்சி / வானொலி அறிவிப்பாளர்"}'::jsonb, '{"speech": 3, "confidence": 3, "outgoing": 2, "creativity": 1}'::jsonb, '{media,entertainment}', '{people,creative}', 670),
  ('writer', '{"en": "Writer", "si": "ලේඛකයා", "ta": "எழுத்தாளர்"}'::jsonb, '{"creativity": 3, "speech": 2, "focus": 2, "independence": 1}'::jsonb, '{media,arts}', '{creative,research}', 680),
  ('translator', '{"en": "Translator", "si": "පරිවර්තක", "ta": "மொழிபெயர்ப்பாளர்"}'::jsonb, '{"speech": 2, "focus": 2, "learning": 2, "intelligence": 1}'::jsonb, '{foreign,media}', '{research,computers}', 690),
  ('musician', '{"en": "Musician", "si": "සංගීතඥයා", "ta": "இசைக்கலைஞர்"}'::jsonb, '{"creativity": 3, "discipline": 2, "confidence": 1, "patience": 1}'::jsonb, '{arts,entertainment}', '{creative}', 700),
  ('actor', '{"en": "Actor", "si": "රංගන ශිල්පියා", "ta": "நடிகர்"}'::jsonb, '{"confidence": 3, "creativity": 2, "outgoing": 2, "emotional_balance": 1}'::jsonb, '{entertainment,arts}', '{creative,people}', 710),
  ('photographer', '{"en": "Photographer", "si": "ඡායාරූප ශිල්පියා", "ta": "புகைப்படக் கலைஞர்"}'::jsonb, '{"creativity": 3, "patience": 2, "skill": 1, "independence": 1}'::jsonb, '{arts,media}', '{creative,outdoors,travel}', 720),
  ('fashion_designer', '{"en": "Fashion designer", "si": "විලාසිතා නිර්මාණකරු", "ta": "ஃபேஷன் வடிவமைப்பாளர்"}'::jsonb, '{"creativity": 3, "skill": 2, "business": 1}'::jsonb, '{fashion,arts}', '{creative,hands_on}', 730),
  ('tailor', '{"en": "Tailor", "si": "ඇඳුම් මසන්නා", "ta": "தையல்காரர்"}'::jsonb, '{"skill": 3, "patience": 2, "focus": 2, "creativity": 1}'::jsonb, '{fashion,labour}', '{hands_on,creative}', 740),
  ('beautician', '{"en": "Beautician", "si": "රූපලාවන්‍ය ශිල්පී", "ta": "அழகுக்கலை நிபுணர்"}'::jsonb, '{"creativity": 2, "gentle_speech": 2, "skill": 2, "social": 1}'::jsonb, '{fashion}', '{hands_on,people,creative}', 750),
  ('fitness_trainer', '{"en": "Fitness trainer", "si": "ශාරීරික යෝග්‍යතා පුහුණුකරු", "ta": "உடற்பயிற்சி பயிற்சியாளர்"}'::jsonb, '{"discipline": 2, "confidence": 2, "outgoing": 2, "hard_work": 1}'::jsonb, '{entertainment,teaching}', '{people,hands_on}', 760),
  ('athlete', '{"en": "Sportsperson", "si": "ක්‍රීඩකයා", "ta": "விளையாட்டு வீரர்"}'::jsonb, '{"discipline": 3, "hard_work": 3, "courage": 2, "teamwork": 1}'::jsonb, '{entertainment}', '{outdoors,hands_on}', 770),
  ('researcher', '{"en": "Scientist / researcher", "si": "විද්‍යාඥ / පර්යේෂක", "ta": "விஞ்ஞானி / ஆய்வாளர்"}'::jsonb, '{"intelligence": 3, "focus": 3, "learning": 3, "patience": 1}'::jsonb, '{research,technology}', '{research}', 780),
  ('religious_leader', '{"en": "Religious / spiritual leader", "si": "ආගමික / ආධ්‍යාත්මික නායක", "ta": "மத / ஆன்மீகத் தலைவர்"}'::jsonb, '{"spirituality": 3, "kindness": 2, "speech": 2, "humility": 2}'::jsonb, '{spiritual,counselling}', '{caring,people}', 790),
  ('yoga_instructor', '{"en": "Yoga / meditation teacher", "si": "යෝගා / භාවනා ගුරු", "ta": "யோகா / தியான ஆசிரியர்"}'::jsonb, '{"spirituality": 2, "patience": 2, "emotional_balance": 2, "gentle_speech": 1}'::jsonb, '{spiritual,teaching}', '{caring,people}', 800)
on conflict (key) do nothing;

alter table job_profiles enable row level security;
alter table user_life_traits enable row level security;
alter table user_job_targets enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on job_profiles, user_life_traits, user_job_targets from anon, authenticated;
    revoke execute on function record_life_trait(uuid, text, smallint), save_job_growth_keys(uuid, text[]),
      drop_job_keys_with_chart(), drop_job_data_on_delete()
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on job_profiles, user_life_traits, user_job_targets to service_role;
    grant execute on function record_life_trait(uuid, text, smallint), save_job_growth_keys(uuid, text[])
      to service_role;
  end if;
end $$;
