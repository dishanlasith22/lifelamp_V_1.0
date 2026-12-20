-- Photo studio, second look (Dec 2026, admin review of the first 32 AI photos: too dark, too many people, an
-- orange cast). The default common prompt asked for "warm documentary" light and mentioned people, which pushed
-- every photo the same way. New default: bright, vivid, sharp, full of detail (the style's own shape comes from the
-- photo style below). Only replaced while the setting still holds an earlier default (an admin's own text is kept).
-- Safe to run again.
update app_settings
   set value = to_jsonb('Highly detailed realistic photograph with rich textures and fine detail everywhere. Bright, vivid, true-to-life colours, sharp focus, high dynamic range, depth and atmosphere. Any person shown is an adult. No text, letters, numbers, signs, logos or watermarks.'::text),
       updated_at = now()
 where key = 'photo_common_prompt'
   and value in (to_jsonb('Realistic, warm documentary photograph. Soft natural light, true-to-life colours, clean simple composition, gentle depth of field. Any people are adults of different backgrounds shown naturally and respectfully. No text, letters, numbers, signs, logos or watermarks.'::text),
                 to_jsonb('Bright, vibrant, high-detail photograph. Clear daylight or bright even light, rich true-to-life colours, sharp focus, crisp textures, one clear main subject, simple uncluttered background. Any person shown is an adult. No text, letters, numbers, signs, logos or watermarks.'::text));

-- Admin decision (same review): AI photos are made at 1024 x 768 (4:3), and a one-photo feed card is 4:3 too, so the
-- whole photo shows. Only replaced while the setting still holds an earlier default.
update app_settings
   set value = '{"width":1024,"height":768}'::jsonb,
       updated_at = now()
 where key = 'photo_image_size'
   and value in ('{"width":1152,"height":768}'::jsonb, '{"width":1024,"height":576}'::jsonb);

-- Admin decision (same review): photo STYLES. 'blend' (default) = one detailed photo that blends a scene with the
-- feel of the article's sub category and a scene that explains the article, joined with shading; 'simple' = one
-- clear subject. The description saved with an article remembers which style it was written for; a photo job in
-- another style writes it again (a description typed by an admin is 'manual' and kept for every style).
alter table articles add column if not exists image_prompt_style text;
do $$ begin
  alter table articles add constraint articles_image_prompt_style_chk
    check (image_prompt_style is null or image_prompt_style in ('blend', 'simple', 'manual'));
exception when duplicate_object then null;
end $$;

insert into app_settings (key, value) values ('photo_style', to_jsonb('blend'::text))
on conflict (key) do nothing;
