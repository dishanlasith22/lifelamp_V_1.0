-- 0019: Content studio settings (admin decision, Dec 2026). Re-runnable.
-- article_word_range: the default length of new catalog articles (Content studio form, "Add article" with AI and
-- lessons written when a user opens the feed). The prompt follows it (articleGenerate.v2.3+).
insert into app_settings (key, value) values
  ('article_word_range', '{"min":400,"max":600}')
on conflict (key) do nothing;
