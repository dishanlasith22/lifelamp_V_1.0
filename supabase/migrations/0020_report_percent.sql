-- 0020: article reports as a share of views (admin decision, Dec 2026). Re-runnable.
-- article_report_percent: a non-sensitive article goes back to review when its distinct open reporters are at least
-- report_suspend_threshold AND at least this percent of its views (users it was delivered to). 0 = count rule only.
-- DECISION: the reporter count stays as a floor, so on an article with very few views a single bad-faith report
-- (1 of 2 views = 50%) can't hide good content for everyone. Sensitive articles still go back on the first report.
insert into app_settings (key, value) values
  ('article_report_percent', '5')
on conflict (key) do nothing;

create or replace function report_article(p_user_id uuid, p_article_id uuid, p_reason text, p_details text)
returns jsonb
language plpgsql as $$
declare
  n int;
  views int;
  sens boolean;
  threshold int;
  pct numeric;
  share numeric;
  moved boolean := false;
begin
  insert into reports (reporter_id, target_type, target_id, reason, details)
  values (p_user_id, 'article', p_article_id::text, p_reason, left(p_details, 500))
  on conflict (reporter_id, target_type, target_id) do nothing;

  select count(distinct r.reporter_id)::int into n from reports r
   where r.target_type = 'article' and r.target_id = p_article_id::text and r.status in ('open', 'reviewing');

  select count(*)::int into views from user_delivered_articles where article_id = p_article_id;
  views := greatest(views, n);  -- someone can report without a delivery row (e.g. the landing page)
  share := case when views > 0 then round(n * 100.0 / views, 2) else 0 end;

  select (t.sensitive or al.discipline in ('health', 'mental_health', 'law', 'safety', 'finance')) into sens
    from articles_library al join taxonomy_topics t on t.topic_key = al.topic_key
   where al.id = p_article_id;

  select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric else 5 end into pct
    from app_settings where key = 'article_report_percent';
  pct := coalesce(pct, 5);

  if coalesce(sens, false) then
    moved := n >= 1;
  else
    threshold := setting_int('report_suspend_threshold', 3);
    moved := n >= threshold and (pct <= 0 or share >= pct);
  end if;

  if moved then
    update articles_library set status = 'draft', reviewed_by = null, reviewed_at = null
     where id = p_article_id and status = 'approved';
    moved := found;
  end if;
  return jsonb_build_object('reports', n, 'views', views, 'report_percent', share, 'back_to_review', moved);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function report_article(uuid, uuid, text, text) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function report_article(uuid, uuid, text, text) to service_role;
  end if;
end $$;
