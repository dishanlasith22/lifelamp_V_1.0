-- 0018: reading a lesson completes it (admin decision, Dec 2026).
-- Articles no longer show a quiz or a "today's small action", so opening the full text ("See more") is the
-- signal that a lesson was done. It counts toward the Life plan's "lessons completed" and gives +1 point to
-- each dimension the article develops, once per article. Quiz / action progress already saved stays valid.
-- Re-runnable.

alter table user_article_progress add column if not exists read_at timestamptz;

-- The 4-argument version is replaced by one with p_read (a default keeps old calls working).
drop function if exists record_article_progress(uuid, uuid, int, boolean);

create or replace function record_article_progress(
  p_user_id uuid, p_article_id uuid, p_quiz_score int, p_action_done boolean, p_read boolean default false)
returns jsonb
language plpgsql as $$
declare
  prev_quiz int;
  prev_action boolean;
  prev_read timestamptz;
  had_row boolean;
  was_done boolean;
  award int := 0;
  tags text[];
begin
  if not exists (select 1 from user_delivered_articles d where d.user_id = p_user_id and d.article_id = p_article_id) then
    raise exception 'NOT_DELIVERED' using errcode = 'P0001';
  end if;

  select p.quiz_score, p.action_done, p.read_at into prev_quiz, prev_action, prev_read
    from user_article_progress p
   where p.user_id = p_user_id and p.article_id = p_article_id
   for update;
  had_row := found;
  -- A lesson already completed by quiz or action is not paid again for reading it (and the other way round).
  was_done := had_row and (prev_quiz is not null or coalesce(prev_action, false) or prev_read is not null);

  if p_quiz_score is not null and (not had_row or prev_quiz is null) and prev_read is null then award := award + 1; end if;
  if coalesce(p_read, false) and not was_done then award := award + 1; end if;
  if coalesce(p_action_done, false) and (not had_row or not coalesce(prev_action, false)) then award := award + 2; end if;

  insert into user_article_progress as p (user_id, article_id, quiz_score, action_done, read_at, completed_at)
  values (p_user_id, p_article_id, p_quiz_score, coalesce(p_action_done, false),
          case when coalesce(p_read, false) then now() end, now())
  on conflict (user_id, article_id) do update
    set quiz_score = coalesce(excluded.quiz_score, p.quiz_score),
        action_done = p.action_done or excluded.action_done,
        read_at = coalesce(p.read_at, excluded.read_at),
        completed_at = now();

  if award > 0 then
    select al.dimension_tags into tags from articles_library al where al.id = p_article_id;
    insert into user_dimension_scores as s (user_id, dimension_key, points)
    select p_user_id, d.key, award from dimensions d where d.key = any(coalesce(tags, '{}'))
    on conflict (user_id, dimension_key) do update set points = s.points + excluded.points, updated_at = now();
  end if;

  return jsonb_build_object('points_awarded', award);
end $$;

-- A lesson is completed when it was read, its quiz answered or its action done.
create or replace function dimension_progress(p_user_id uuid)
returns table (dimension_key text, lessons_completed int, actions_done int, reflections int)
language sql stable as $$
  select d.key,
         (select count(*)::int from user_article_progress p
            join articles_library a on a.id = p.article_id
           where p.user_id = p_user_id and d.key = any(a.dimension_tags)
             and (p.read_at is not null or p.quiz_score is not null or p.action_done)),
         (select count(*)::int from user_article_progress p
            join articles_library a on a.id = p.article_id
           where p.user_id = p_user_id and d.key = any(a.dimension_tags) and p.action_done),
         (select count(*)::int from weekly_reflections r
            cross join lateral jsonb_array_elements(r.answers) e
           where r.user_id = p_user_id and e ->> 'dimension_key' = d.key
             and length(btrim(coalesce(e ->> 'answer', ''))) > 0)
    from dimensions d;
$$;

-- get_user_plan (copy of 0008): a linked lesson shows as done when it was read too.
create or replace function get_user_plan(p_user_id uuid, p_week_start date)
returns jsonb
language plpgsql as $$
declare
  v_tpl uuid;
  v_nodes jsonb;
  v_dims jsonb;
begin
  v_tpl := ensure_user_plan(p_user_id);
  perform refresh_dimension_levels(p_user_id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', un.id,
           'dimension_key', tn.dimension_key,
           'stage', tn.stage,
           'title', tn.title,
           'description', tn.description,
           'sort_order', tn.sort_order,
           'parent_id', (select pu.id from user_plan_nodes pu
                          where pu.user_id = p_user_id and pu.template_node_id = tn.parent_node_id),
           'status', un.status,
           'personalized_text', un.personalized_text,
           'completed_at', un.completed_at,
           'current_template', tn.template_id = v_tpl,
           'topics', (select coalesce(jsonb_agg(jsonb_build_object(
                         'topic_key', t.topic_key,
                         'labels', t.labels,
                         'done', exists (select 1 from user_article_progress p
                                           join articles_library a on a.id = p.article_id
                                          where p.user_id = p_user_id and a.topic_key = t.topic_key
                                            and (p.read_at is not null or p.quiz_score is not null or p.action_done)))
                       order by array_position(tn.linked_topic_keys, t.topic_key)), '[]'::jsonb)
                        from taxonomy_topics t
                       where t.topic_key = any(tn.linked_topic_keys) and t.active)
         ) order by tn.sort_order), '[]'::jsonb)
    into v_nodes
    from user_plan_nodes un
    join plan_template_nodes tn on tn.id = un.template_node_id
   where un.user_id = p_user_id
     and (tn.template_id = v_tpl or un.status = 'completed');

  select coalesce(jsonb_agg(jsonb_build_object(
           'key', d.key,
           'labels', d.labels,
           'points', coalesce(s.points, 0),
           'level', coalesce(s.level, 1),
           'level_labels', cur.labels,
           'level_description', cur.description,
           'progress', jsonb_build_object('lessons_completed', pr.lessons_completed,
                                          'actions_done', pr.actions_done,
                                          'reflections', pr.reflections),
           'next_level', case when nxt.level is null then null else jsonb_build_object(
                           'level', nxt.level, 'labels', nxt.labels, 'criteria', nxt.criteria) end
         ) order by d.sort_order), '[]'::jsonb)
    into v_dims
    from dimensions d
    join dimension_progress(p_user_id) pr on pr.dimension_key = d.key
    left join user_dimension_scores s on s.user_id = p_user_id and s.dimension_key = d.key
    left join dimension_levels cur on cur.dimension_key = d.key and cur.level = coalesce(s.level, 1)
    left join dimension_levels nxt on nxt.dimension_key = d.key and nxt.level = coalesce(s.level, 1) + 1;

  return jsonb_build_object(
    'has_template', v_tpl is not null,
    'nodes', v_nodes,
    'dimensions', v_dims,
    'reflection_submitted', exists (select 1 from weekly_reflections r
                                     where r.user_id = p_user_id and r.week_start = p_week_start));
end $$;

-- Small actions are no longer offered under lessons, so the rubric cannot ask for them: the "actions done"
-- criteria become 0 (admins can still set them in the rubric editor). Lessons and reflections stay.
update dimension_levels
   set criteria = criteria || '{"actions_done":0}'::jsonb
 where coalesce((criteria ->> 'actions_done')::int, 0) > 0;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function record_article_progress(uuid, uuid, int, boolean, boolean)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function record_article_progress(uuid, uuid, int, boolean, boolean) to service_role;
  end if;
end $$;
