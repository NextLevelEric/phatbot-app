-- Preserve the original workout and use a revision to reject stale lifecycle requests.
alter table public.workout_sessions
  add column cancelled_at timestamptz,
  add column workout_resumed_at timestamptz,
  add column recovered_from_cancellation boolean not null default false,
  add column lifecycle_revision integer not null default 0;

create function phatbot_private.guard_workout_lifecycle()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'in_progress' and (tg_op = 'INSERT' or old.status <> 'in_progress') then
    -- Shared by template starts, program starts, room joins and workout recovery.
    perform pg_advisory_xact_lock(hashtextextended(new.athlete_user_id::text, 172593));
    if exists (
      select 1 from public.workout_sessions w
      where w.athlete_user_id = new.athlete_user_id and w.status = 'in_progress' and w.id <> new.id
    ) then
      raise sqlstate 'PT409' using message = 'Another workout is already active';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.lifecycle_revision := 0;
    new.cancelled_at := null;
    new.workout_resumed_at := null;
    new.recovered_from_cancellation := false;
  else
    new.lifecycle_revision := old.lifecycle_revision;
    new.workout_resumed_at := old.workout_resumed_at;
    new.recovered_from_cancellation := old.recovered_from_cancellation;
    if new.status is not distinct from old.status then
      new.cancelled_at := old.cancelled_at;
    elsif new.status = 'cancelled' and new.cancelled_at is not null then
      new.cancelled_at := clock_timestamp();
    end if;
    if new.status is distinct from old.status or new.paused_at is distinct from old.paused_at then
      new.lifecycle_revision := old.lifecycle_revision + 1;
    end if;
    if new.status = 'in_progress' and (old.status <> 'in_progress' or
        (old.paused_at is not null and new.paused_at is null)) then
      new.workout_resumed_at := clock_timestamp();
      if old.status = 'cancelled' then new.recovered_from_cancellation := true; end if;
    end if;
  end if;
  return new;
end $$;

create trigger workout_sessions_lifecycle_guard
before insert or update of status, paused_at, lifecycle_revision, cancelled_at,
  workout_resumed_at, recovered_from_cancellation on public.workout_sessions
for each row execute function phatbot_private.guard_workout_lifecycle();

create function public.transition_my_workout(
  p_session_id uuid,
  p_action text,
  p_revision integer,
  p_completion_time timestamptz default null,
  p_notes jsonb default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  workout public.workout_sessions%rowtype;
  action_at timestamptz;
  finish_at timestamptz;
  pause_start timestamptz;
begin
  if caller is null then raise sqlstate 'PT401' using message = 'Sign in required'; end if;

  select * into workout from public.workout_sessions
  where id = p_session_id and athlete_user_id = caller for update;
  if not found then raise sqlstate 'PT404' using message = 'Workout unavailable'; end if;
  action_at := clock_timestamp();

  -- The response can be lost after commit. A retry of the same transition
  -- returns the committed row without rerunning any side effects.
  if workout.lifecycle_revision = p_revision + 1 and (
    (p_action = 'complete' and workout.status = 'completed') or
    (p_action = 'cancel' and workout.status = 'cancelled' and workout.cancelled_at is not null) or
    (p_action = 'pause' and workout.status = 'in_progress' and workout.pause_reason = 'athlete') or
    (p_action = 'resume' and workout.status = 'in_progress' and workout.paused_at is null) or
    (p_action = 'undo' and workout.status = 'in_progress')
  ) then
    return to_jsonb(workout);
  end if;

  if workout.lifecycle_revision is distinct from p_revision then
    raise sqlstate 'PT412' using message = 'Workout status changed';
  end if;

  if workout.status = 'in_progress' and workout.paused_at is null
    and p_action in ('pause', 'complete', 'cancel') and p_notes is not null then
    update public.exercise_sessions es set notes = entry.notes
    from jsonb_to_recordset(coalesce(p_notes->'exercises', '[]'::jsonb)) as entry(id uuid, notes text)
    where es.workout_session_id = workout.id and es.id = entry.id;
    if p_notes ? 'workout' then
      workout.notes := p_notes->>'workout';
    end if;
  end if;

  if p_action = 'complete' and workout.status in ('in_progress', 'cancelled') then
    finish_at := case when workout.status = 'cancelled'
      then coalesce(p_completion_time, workout.cancelled_at) else action_at end;
    if finish_at is null or finish_at < workout.started_at or finish_at > action_at then
      raise sqlstate 'PT422' using message = 'Invalid completion time';
    end if;
    if not exists (
      select 1 from public.exercise_sessions es
      join public.sets s on s.exercise_session_id = es.id
      where es.workout_session_id = workout.id
    ) then
      raise sqlstate 'PT423' using message = 'Log at least one set';
    end if;

    update public.workout_sessions
    set status = 'completed', completed_at = finish_at, notes = workout.notes,
        total_paused_seconds = workout.total_paused_seconds
          + greatest(0, floor(extract(epoch from finish_at - workout.paused_at)))::integer,
        paused_at = null, pause_reason = null
    where id = workout.id returning * into workout;
  elsif p_action = 'cancel' and workout.status = 'in_progress' then
    update public.workout_sessions
    set status = 'cancelled', cancelled_at = action_at, notes = workout.notes
    where id = workout.id returning * into workout;
  elsif p_action = 'pause' and workout.status = 'in_progress' and workout.paused_at is null then
    update public.workout_sessions
    set paused_at = action_at, pause_reason = 'athlete', notes = workout.notes
    where id = workout.id returning * into workout;
  elsif (p_action = 'resume' and (workout.status = 'cancelled' or
        (workout.status = 'in_progress' and workout.paused_at is not null))) or
        (p_action = 'undo' and workout.status = 'cancelled' and workout.cancelled_at is not null) then
    -- Undo a cancellation of a paused workout without starting its clock.
    if p_action = 'undo' and workout.paused_at is not null then
      update public.workout_sessions set status = 'in_progress', cancelled_at = null
      where id = workout.id returning * into workout;
    else
      pause_start := coalesce(workout.paused_at, workout.cancelled_at);
      update public.workout_sessions
      set status = 'in_progress', cancelled_at = null, paused_at = null, pause_reason = null,
          total_paused_seconds = workout.total_paused_seconds
            + greatest(0, floor(extract(epoch from action_at - pause_start)))::integer
      where id = workout.id returning * into workout;
    end if;
  else
    raise sqlstate 'PT412' using message = 'Workout status changed';
  end if;

  return to_jsonb(workout);
end $$;

revoke all on function public.transition_my_workout(uuid, text, integer, timestamptz, jsonb) from public, anon;
grant execute on function public.transition_my_workout(uuid, text, integer, timestamptz, jsonb) to authenticated;

-- Check the current row again after waiting for any concurrent lifecycle update.
-- A historical session gets a fresh inactivity window when explicitly resumed.
create or replace function public.reconcile_my_stale_workouts()
returns table(session_id uuid, action text)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then raise exception 'Authentication required'; end if;

  return query
  update public.workout_sessions ws
  set status = 'cancelled', cancelled_at = null
  where ws.athlete_user_id = caller and ws.status = 'in_progress'
    and greatest(ws.paused_at, ws.workout_resumed_at) <= now() - interval '24 hours'
    and ws.paused_at is not null
  returning ws.id, 'abandoned'::text;

  return query
  update public.workout_sessions ws
  set paused_at = now(), pause_reason = 'inactive'
  where ws.athlete_user_id = caller and ws.status = 'in_progress' and ws.paused_at is null
    and greatest(ws.started_at, ws.workout_resumed_at) <= now() - interval '90 minutes'
    and not exists (
      select 1 from public.exercise_sessions es
      join public.sets s on s.exercise_session_id = es.id
      where es.workout_session_id = ws.id and s.created_at > now() - interval '90 minutes'
    )
  returning ws.id, 'paused'::text;
end $$;

-- Keep the existing program rotation logic for a completion of the original row.
create or replace function phatbot_private.advance_program_rotation_on_completion()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare
  assignment public.athlete_program_enrollments%rowtype;
  remaining uuid[];
  following uuid;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  if new.program_assignment_id is null then return new; end if;
  if old.status not in ('in_progress', 'cancelled') then
    raise exception 'Only an in-progress or cancelled program workout can be completed';
  end if;
  if not exists (
    select 1 from public.exercise_sessions es
    join public.sets logged on logged.exercise_session_id = es.id
    where es.workout_session_id = new.id
  ) then raise exception 'Log at least one set before completing a program workout'; end if;
  select a.* into assignment from public.athlete_program_enrollments a
  where a.id = new.program_assignment_id for update;
  if assignment.id is null or assignment.status <> 'active'
    or assignment.next_program_day_id <> new.program_day_id
    or new.program_sequence_advanced_at is not null then return new; end if;
  -- A newer completion of this day may already have consumed the original turn,
  -- including when the rotation has wrapped back to the same day.
  if (old.status = 'cancelled' or old.recovered_from_cancellation) and exists (
    select 1 from public.workout_sessions w
    where w.program_assignment_id = new.program_assignment_id
      and w.program_day_id = new.program_day_id and w.id <> new.id
      and w.started_at >= new.started_at and w.program_sequence_advanced_at is not null
  ) then return new; end if;
  if cardinality(assignment.remaining_program_day_ids) > 0 then
    remaining := assignment.remaining_program_day_ids[2:];
    following := remaining[1];
    if following is null then
      select day.id into following from public.training_program_days day
      where day.program_id = assignment.program_id order by day.day_number limit 1;
    end if;
  end if;
  if following is null then
    select day.id into following from public.training_program_days day
    where day.program_id = assignment.program_id
      and day.day_number > (select current_day.day_number from public.training_program_days current_day where current_day.id = new.program_day_id)
    order by day.day_number limit 1;
    if following is null then
      select day.id into following from public.training_program_days day
      where day.program_id = assignment.program_id order by day.day_number limit 1;
    end if;
  end if;
  if following is null then raise exception 'Assigned program version has no ordered workouts'; end if;
  update public.athlete_program_enrollments
  set next_program_day_id = following,
      remaining_program_day_ids = coalesce(remaining, '{}'::uuid[])
  where id = assignment.id;
  new.program_sequence_advanced_at := clock_timestamp();
  return new;
end $$;

-- Qualify Eager Beaver result columns to distinguish them from the RPC's output parameters.
create or replace function public.get_live_workout_room_standings(
  p_room_id uuid,
  p_competition public.competition_kind
)
returns table(
  athlete_user_id uuid,
  athlete_name text,
  workout_session_id uuid,
  session_status text,
  competition public.competition_kind,
  score numeric,
  result_label text,
  detail_label text,
  evidence_count integer,
  rank bigint
)
language plpgsql
stable
security definer
set search_path = 'public'
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then raise exception 'Authentication required'; end if;
  if p_competition not in ('beast'::public.competition_kind, 'eager_beaver'::public.competition_kind) then
    raise exception 'Train Together currently supports Beast and Eager Beaver';
  end if;
  if not exists (
    select 1 from public.live_workout_rooms r
    where r.id = p_room_id
      and (r.host_user_id = caller or exists (
        select 1 from public.live_workout_room_members m
        where m.room_id = r.id and m.athlete_user_id = caller
      ))
  ) then raise exception 'Not authorized to view this Train Together room'; end if;

  if p_competition = 'beast'::public.competition_kind then
    return query
    select b.athlete_user_id,b.athlete_name,b.workout_session_id,b.session_status,
      'beast'::public.competition_kind,b.score,b.result_label,
      case when b.comparable_exercises > 0
        then b.comparable_exercises::text || ' comparable lift' || case when b.comparable_exercises=1 then '' else 's' end
        else 'Building baseline' end,
      b.comparable_exercises,b.rank
    from public.get_live_workout_room_beast(p_room_id) b
    join public.workout_sessions active_ws on active_ws.id=b.workout_session_id
    where active_ws.paused_at is null;
    return;
  end if;

  return query
  with members as (
    select m.athlete_user_id,m.workout_session_id,ws.status::text session_status,
      coalesce(nullif(trim(p.display_name),''),'PHATBOT Athlete') athlete_name
    from public.live_workout_room_members m
    join public.workout_sessions ws on ws.id=m.workout_session_id
    left join public.profiles p on p.id=m.athlete_user_id
    where m.room_id=p_room_id and ws.paused_at is null
  ),
  exercise_rollup as (
    select mem.athlete_user_id,mem.workout_session_id,mem.session_status,mem.athlete_name,
      count(xs.id) filter(where xs.result='progression')::numeric progression_count,
      count(xs.id) filter(where xs.result='neutral')::numeric neutral_count,
      count(xs.id) filter(where xs.result='regression')::numeric regression_count,
      count(xs.id) filter(where xs.result in ('progression','neutral','regression'))::numeric opportunities
    from members mem
    left join public.exercise_sessions es on es.workout_session_id=mem.workout_session_id
    left join public.exercise_scores xs on xs.exercise_session_id=es.id and xs.athlete_user_id=mem.athlete_user_id
    group by mem.athlete_user_id,mem.workout_session_id,mem.session_status,mem.athlete_name
  ),
  scored as (
    select *,
      case when opportunities>0
        then round(((progression_count + neutral_count*0.5 + 2.0)/nullif(opportunities+4.0,0))*100,2)
      end eager_score
    from exercise_rollup
  ),
  ranked as (
    select *,case when eager_score is not null then rank() over(order by eager_score desc nulls last) end eager_rank
    from scored
  )
  select r.athlete_user_id,r.athlete_name,r.workout_session_id,r.session_status,
    'eager_beaver'::public.competition_kind,r.eager_score,
    case
      when r.eager_score is not null and r.session_status='completed' then round(r.eager_score,1)::text || ' Eager'
      when r.eager_score is not null then round(r.eager_score,1)::text || ' Eager so far'
      when r.session_status='cancelled' then 'Workout ended'
      else 'Log a comparable exercise'
    end,
    case when opportunities>0
      then progression_count::integer::text || ' PO win' || case when progression_count=1 then '' else 's' end ||
        ' · ' || opportunities::integer::text || ' opportunit' || case when opportunities=1 then 'y' else 'ies' end
      else 'No comparable PO opportunities yet' end,
    opportunities::integer,eager_rank
  from ranked r
  order by r.eager_score desc nulls last,r.athlete_name;
end
$function$;
