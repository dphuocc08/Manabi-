-- Manabi: apply an ordered batch once and return this account's changes.
begin;

create or replace function public.sync_progress(
    p_user_id uuid, p_events jsonb, p_since bigint
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
    uid uuid := auth.uid();
    evt jsonb;
    payload jsonb;
    kind text;
    day_number integer;
    word_id integer;
    previous_stage integer;
    previous_due bigint;
    stage integer;
    due bigint;
    day_start bigint;
    result jsonb;
begin
    if uid is null or uid is distinct from p_user_id then
        raise exception 'Account changed' using errcode = '42501';
    end if;
    if p_since is null or p_since < 0 or jsonb_typeof(p_events) is distinct from 'array'
        or jsonb_array_length(p_events) > 100 then
        raise exception 'Invalid sync request';
    end if;

    -- Serialize both reads and writes for one learner before allocating revisions.
    perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
    insert into public.user_profiles(user_id) values (uid) on conflict do nothing;

    for evt in select value from jsonb_array_elements(p_events) loop
        if (evt->>'userId')::uuid is distinct from uid then
            raise exception 'Unexpected event owner' using errcode = '42501';
        end if;
        kind := evt->>'type';
        payload := evt->'payload';
        day_number := (evt->>'localDay')::integer;
        if date '1970-01-01' + day_number is distinct from (evt->>'localDate')::date then
            raise exception 'Inconsistent study date';
        end if;
        insert into public.sync_applied_events
            (user_id, event_id, event_type, local_day, local_date, tz_offset_minutes)
        values (uid, (evt->>'eventId')::uuid, kind, day_number,
                (evt->>'localDate')::date, (evt->>'tzOffsetMinutes')::smallint)
        on conflict (user_id, event_id) do nothing;
        if not found then continue; end if;

        word_id := (payload->>'vocabId')::integer;
        case kind
        when 'vocab_saved' then
            insert into public.user_vocab_states(user_id, vocab_id, is_saved)
            values (uid, word_id, (payload->>'saved')::boolean)
            on conflict (user_id, vocab_id) do update set is_saved = excluded.is_saved;
        when 'vocab_wrong' then
            insert into public.user_vocab_states(user_id, vocab_id, is_wrong)
            values (uid, word_id, (payload->>'wrong')::boolean)
            on conflict (user_id, vocab_id) do update set is_wrong = excluded.is_wrong;
        when 'vocab_mastered' then
            insert into public.user_vocab_states(user_id, vocab_id, is_mastered)
            values (uid, word_id, (payload->>'mastered')::boolean)
            on conflict (user_id, vocab_id) do update set is_mastered = excluded.is_mastered;
        when 'review_answer' then
            select review_stage, review_due_ms into previous_stage, previous_due
            from public.user_vocab_states where user_id = uid and vocab_id = word_id;
            stage := (payload->>'stage')::integer;
            due := (payload->>'due')::bigint;
            -- Older clients and imports send a schedule, not an answer timestamp.
            if payload ? 'dayStart' then
                day_start := (payload->>'dayStart')::bigint;
                if (payload->>'correct')::boolean then
                    if previous_stage >= 0 and previous_due > day_start then continue; end if;
                    stage := least(coalesce(previous_stage, -1) + 1, 4);
                    due := (payload->'dueDates'->>stage)::bigint;
                else
                    stage := -1;
                    due := day_start;
                end if;
            elsif (payload->>'imported')::boolean and
                  (previous_stage, previous_due) >= (stage, due) then
                continue;
            end if;
            if stage is null or due is null then raise exception 'Invalid review'; end if;
            insert into public.user_vocab_states(user_id, vocab_id, review_stage, review_due_ms)
            values (uid, word_id, stage, due)
            on conflict (user_id, vocab_id) do update
            set review_stage = excluded.review_stage, review_due_ms = excluded.review_due_ms;
        when 'batch_completed' then
            insert into public.user_completed_batches as b
                (user_id, batch_key, best_pct, total, last_played_at)
            values (uid, payload->>'batchKey', (payload->>'bestPct')::smallint,
                    (payload->>'total')::integer, (payload->>'lastPlayedAt')::timestamptz)
            on conflict (user_id, batch_key) do update set
                best_pct = greatest(b.best_pct, excluded.best_pct),
                total = case when excluded.last_played_at >= b.last_played_at
                             then excluded.total else b.total end,
                last_played_at = greatest(b.last_played_at, excluded.last_played_at);
        when 'study_activity' then
            insert into public.user_study_days as d
                (user_id, local_day, local_date, tz_offset_minutes, study_count)
            values (uid, day_number, (evt->>'localDate')::date,
                    (evt->>'tzOffsetMinutes')::smallint, (payload->>'delta')::integer)
            on conflict (user_id, local_day) do update set
                study_count = case when (payload->>'imported')::boolean
                    then greatest(d.study_count, excluded.study_count)
                    else d.study_count + excluded.study_count end;
        when 'daily_goal' then
            update public.user_profiles set daily_goal = (payload->>'dailyGoal')::smallint
            where user_id = uid;
        else
            raise exception 'Unknown study event';
        end case;
    end loop;

    with words as (
        select vocab_id, is_saved, is_wrong, is_mastered, review_stage, review_due_ms, revision
        from public.user_vocab_states where user_id = uid and revision > p_since
    ), batches as (
        select batch_key, best_pct, total, last_played_at, revision
        from public.user_completed_batches where user_id = uid and revision > p_since
    ), days as (
        select local_day, local_date, study_count, revision
        from public.user_study_days where user_id = uid and revision > p_since
    )
    select jsonb_build_object(
        'userId', uid,
        'revision', greatest(p_since, p.revision, (select max(revision) from words),
                             (select max(revision) from batches), (select max(revision) from days)),
        'dailyGoal', case when p.revision > p_since then p.daily_goal end,
        'vocabStates', coalesce((select jsonb_agg(w) from words w), '[]'::jsonb),
        'completedBatches', coalesce((select jsonb_agg(b) from batches b), '[]'::jsonb),
        'studyDays', coalesce((select jsonb_agg(d) from days d), '[]'::jsonb)
    ) into result from public.user_profiles p where p.user_id = uid;
    return result;
end;
$$;

revoke all on function public.sync_progress(uuid, jsonb, bigint) from public, anon;
grant execute on function public.sync_progress(uuid, jsonb, bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
