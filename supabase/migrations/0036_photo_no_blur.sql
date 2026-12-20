-- Photo studio (admin decision, Dec 2026): no AI photo may have a blurred background ("it does not look good").
-- The prompt code (imagePrompt.v4.1) already asks every photo for sharp focus from front to back; this also takes
-- "depth and atmosphere" (read by the models as haze / a soft background) out of the default common prompt and adds
-- the blur words to the default negative prompt. Only replaced while a setting still holds an earlier default (an
-- admin's own text is kept). Safe to run again.
update app_settings
   set value = to_jsonb('Highly detailed realistic photograph with rich textures and fine detail everywhere. Bright, vivid, true-to-life colours, high dynamic range. Everything in sharp focus from front to back, the background as sharp and detailed as the subject (deep depth of field, no blur, no bokeh, no haze). Any person shown is an adult. No text, letters, numbers, signs, logos or watermarks.'::text),
       updated_at = now()
 where key = 'photo_common_prompt'
   and value = to_jsonb('Highly detailed realistic photograph with rich textures and fine detail everywhere. Bright, vivid, true-to-life colours, sharp focus, high dynamic range, depth and atmosphere. Any person shown is an adult. No text, letters, numbers, signs, logos or watermarks.'::text);

update app_settings
   set value = to_jsonb('text, letters, words, caption, watermark, logo, signature, blurry, blurred background, bokeh, shallow depth of field, out of focus, soft focus, haze, low quality, distorted hands, extra fingers, deformed face, nudity, gore, blood, weapon'::text),
       updated_at = now()
 where key = 'photo_negative_prompt'
   and value = to_jsonb('text, letters, words, caption, watermark, logo, signature, blurry, low quality, distorted hands, extra fingers, deformed face, nudity, gore, blood, weapon'::text);
