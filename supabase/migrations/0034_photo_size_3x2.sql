-- 0034: default AI photo size 1152 x 768 (3:2), the shape of a one-photo feed card, so nothing is cropped
-- (admin decision, Dec 2026). Changes only the old default 1024 x 576; a size the admin chose is kept.
-- Re-runnable.
update app_settings
   set value = '{"width": 1152, "height": 768}'::jsonb, updated_at = now()
 where key = 'photo_image_size' and value = '{"width": 1024, "height": 576}'::jsonb;
