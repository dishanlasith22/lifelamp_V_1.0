-- 0008: Lifetime plan & flowchart (Objective 4, Section 6.6).
-- Templates → user nodes, dimension levels computed from data (never guessed by AI),
-- node status changes, weekly reflection. Idempotent (create or replace).

-- ---------------------------------------------------------------------------
-- dimension_progress: the three rubric counters per dimension (Section 2, Objective 4).
--   lessons_completed = delivered lessons with a quiz answered or the action done, tagged with the dimension
--   actions_done      = lessons whose "small action" was done
--   reflections       = weekly reflection answers written for the dimension
-- ---------------------------------------------------------------------------
create or replace function dimension_progress(p_user_id uuid)
returns table (dimension_key text, lessons_completed int, actions_done int, reflections int)
language sql stable as $$
  select d.key,
         (select count(*)::int from user_article_progress p
            join articles_library a on a.id = p.article_id
           where p.user_id = p_user_id and d.key = any(a.dimension_tags)
             and (p.quiz_score is not null or p.action_done)),
         (select count(*)::int from user_article_progress p
            join articles_library a on a.id = p.article_id
           where p.user_id = p_user_id and d.key = any(a.dimension_tags) and p.action_done),
         (select count(*)::int from weekly_reflections r
            cross join lateral jsonb_array_elements(r.answers) e
           where r.user_id = p_user_id and e ->> 'dimension_key' = d.key
             and length(btrim(coalesce(e ->> 'answer', ''))) > 0)
    from dimensions d;
$$;

-- Level = the highest rubric level whose criteria are all met (level 1 always).
create or replace function refresh_dimension_levels(p_user_id uuid)
returns void
language sql as $$
  insert into user_dimension_scores as s (user_id, dimension_key, level)
  select p_user_id, pr.dimension_key,
         coalesce((select max(l.level) from dimension_levels l
                    where l.dimension_key = pr.dimension_key
                      and pr.lessons_completed >= coalesce((l.criteria ->> 'lessons_completed')::int, 0)
                      and pr.actions_done      >= coalesce((l.criteria ->> 'actions_done')::int, 0)
                      and pr.reflections       >= coalesce((l.criteria ->> 'reflections')::int, 0)), 1)
    from dimension_progress(p_user_id) pr
  on conflict (user_id, dimension_key) do update
    set level = excluded.level, updated_at = now()
    where s.level is distinct from excluded.level;
$$;

-- Best active template for the user: most specific (situation, country) first, newest version.
create or replace function user_plan_template(p_user_id uuid)
returns uuid
language sql stable as $$
  select pt.id
    from users u
    join plan_templates pt on pt.age_group_id = u.age_group_id and pt.active
                          and pt.life_situation in (coalesce(u.life_situation, 'any'), 'any')
                          and pt.country in (coalesce(u.country::text, 'GLOBAL'), 'GLOBAL')
   where u.id = p_user_id
   order by (pt.life_situation <> 'any') desc, (pt.country <> 'GLOBAL') desc, pt.version desc
   limit 1;
$$;

-- Instantiate the template into user_plan_nodes (new template nodes only; existing ones kept).
-- DECISION: 'now' → active, 'horizon' → horizon, 'past' and 'next' → upcoming. Nothing is marked
-- completed for the user automatically: "past" on the flowchart is what the user really completed.
create or replace function ensure_user_plan(p_user_id uuid)
returns uuid
language plpgsql as $$
declare v_tpl uuid := user_plan_template(p_user_id);
begin
  if v_tpl is null then return null; end if;
  insert into user_plan_nodes (user_id, template_node_id, status)
  select p_user_id, n.id,
         case n.stage when 'now' then 'active' when 'horizon' then 'horizon' else 'upcoming' end
    from plan_template_nodes n
   where n.template_id = v_tpl
  on conflict (user_id, template_node_id) do nothing;
  return v_tpl;
end $$;

-- ---------------------------------------------------------------------------
-- get_user_plan: everything the Life plan page needs, in one call (no AI).
-- Nodes = the current template's nodes + completed nodes from earlier templates (life history).
-- ---------------------------------------------------------------------------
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
                                            and (p.quiz_score is not null or p.action_done)))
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

-- ---------------------------------------------------------------------------
-- set_plan_node_status: the user marks a node active / completed / skipped / upcoming.
-- Completing a node the first time gives +3 points to its dimension.
-- DECISION: completed_at stays set when a node is re-opened, so re-completing never re-awards.
-- ---------------------------------------------------------------------------
create or replace function set_plan_node_status(p_user_id uuid, p_node_id uuid, p_status text)
returns jsonb
language plpgsql as $$
declare
  n user_plan_nodes;
  v_dim text;
  v_award int := 0;
begin
  if p_status not in ('active', 'completed', 'skipped', 'upcoming') then
    raise exception 'INVALID_STATUS';
  end if;
  select * into n from user_plan_nodes where id = p_node_id and user_id = p_user_id for update;
  if not found then raise exception 'PLAN_NODE_NOT_FOUND'; end if;

  if p_status = 'completed' and n.completed_at is null then
    v_award := 3;
    select dimension_key into v_dim from plan_template_nodes where id = n.template_node_id;
    insert into user_dimension_scores as s (user_id, dimension_key, points)
    values (p_user_id, v_dim, v_award)
    on conflict (user_id, dimension_key) do update set points = s.points + excluded.points, updated_at = now();
  end if;

  update user_plan_nodes
     set status = p_status,
         completed_at = case when p_status = 'completed' then coalesce(completed_at, now()) else completed_at end
   where id = p_node_id;
  return jsonb_build_object('status', p_status, 'points_awarded', v_award);
end $$;

-- ---------------------------------------------------------------------------
-- submit_reflection: once per user per week. Each answered dimension: +2 points, and if the user
-- has no active node in that dimension, the next upcoming node becomes active.
-- ---------------------------------------------------------------------------
create or replace function submit_reflection(p_user_id uuid, p_week_start date, p_answers jsonb)
returns jsonb
language plpgsql as $$
declare
  v_tpl uuid := ensure_user_plan(p_user_id);
  e jsonb;
  v_dim text;
  v_points int := 0;
  v_activated int := 0;
  v_next uuid;
begin
  insert into weekly_reflections (user_id, week_start, answers)
  values (p_user_id, p_week_start, p_answers)
  on conflict (user_id, week_start) do nothing;
  if not found then raise exception 'REFLECTION_ALREADY_SUBMITTED'; end if;

  for e in select * from jsonb_array_elements(p_answers) loop
    v_dim := e ->> 'dimension_key';
    continue when length(btrim(coalesce(e ->> 'answer', ''))) = 0
               or not exists (select 1 from dimensions where key = v_dim);
    v_points := v_points + 2;
    insert into user_dimension_scores as s (user_id, dimension_key, points)
    values (p_user_id, v_dim, 2)
    on conflict (user_id, dimension_key) do update set points = s.points + 2, updated_at = now();

    if v_tpl is not null and not exists (
         select 1 from user_plan_nodes un join plan_template_nodes tn on tn.id = un.template_node_id
          where un.user_id = p_user_id and tn.template_id = v_tpl and tn.dimension_key = v_dim
            and un.status = 'active') then
      select un.id into v_next
        from user_plan_nodes un join plan_template_nodes tn on tn.id = un.template_node_id
       where un.user_id = p_user_id and tn.template_id = v_tpl and tn.dimension_key = v_dim
         and un.status = 'upcoming'
       order by tn.sort_order limit 1;
      if v_next is not null then
        update user_plan_nodes set status = 'active' where id = v_next;
        v_activated := v_activated + 1;
      end if;
    end if;
  end loop;

  perform refresh_dimension_levels(p_user_id);
  return jsonb_build_object('points_awarded', v_points, 'nodes_activated', v_activated);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function dimension_progress(uuid) from public, anon, authenticated;
    revoke execute on function refresh_dimension_levels(uuid) from public, anon, authenticated;
    revoke execute on function user_plan_template(uuid) from public, anon, authenticated;
    revoke execute on function ensure_user_plan(uuid) from public, anon, authenticated;
    revoke execute on function get_user_plan(uuid, date) from public, anon, authenticated;
    revoke execute on function set_plan_node_status(uuid, uuid, text) from public, anon, authenticated;
    revoke execute on function submit_reflection(uuid, date, jsonb) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
