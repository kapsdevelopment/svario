-- A fresh key when the host re-enables reactions invalidates in-flight taps.
-- Null means disabled. The key alone never authorizes a reaction.
alter table app_private.live_survey_sessions
  add column reaction_key uuid default gen_random_uuid();

-- Short-lived counters, not survey answers. Separate from the answer hash,
-- bounded to one row per reacting device for the current slide only.
create unlogged table app_private.live_survey_reactions (
  session_id uuid not null references app_private.live_survey_sessions(id) on delete cascade,
  sender_hash bytea not null,
  counts jsonb not null,
  sent_at timestamptz not null default clock_timestamp(),
  primary key (session_id, sender_hash)
);

alter table app_private.live_survey_reactions enable row level security;
revoke all on app_private.live_survey_reactions from public, anon, authenticated, service_role;

create function app_private.clear_live_survey_reactions()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  delete from app_private.live_survey_reactions where session_id = old.id;
  return null;
end;
$$;
revoke execute on function app_private.clear_live_survey_reactions() from public, anon, authenticated, service_role;

create trigger clear_live_survey_reactions
after update of step, closed_at, reaction_key on app_private.live_survey_sessions
for each row when (old.step is distinct from new.step
  or old.closed_at is distinct from new.closed_at or old.reaction_key is distinct from new.reaction_key)
execute function app_private.clear_live_survey_reactions();

-- Include the setting in existing polls. Only the host receives totals.
create or replace function app_private.get_live_survey_host(p_session_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_session app_private.live_survey_sessions%rowtype;
  v_closed boolean;
  v_results jsonb;
begin
  select * into v_session from app_private.live_survey_sessions
  where id = p_session_id and purge_at > statement_timestamp();

  if not found or not app_private.can_host_live_survey(v_session.survey_id) then
    return null;
  end if;

  v_closed := v_session.closed_at is not null or v_session.expires_at <= statement_timestamp();
  select coalesce(jsonb_agg(jsonb_build_object(
    'step', q.position - 1, 'question', q.question, 'counts', coalesce(totals.counts, '{}'::jsonb)
  ) || case when q.question ->> 'type' = 'free_text' then (
    select jsonb_build_object(
      'texts', coalesce(jsonb_agg(jsonb_build_object('text', a.answer) order by a.id)
        filter (where a.approved), '[]'::jsonb),
      'pendingCount', count(*) filter (where not a.approved and not v_closed)
    )
    from app_private.live_survey_text_answers a
    where a.session_id = p_session_id and a.step = q.position - 1 and a.answer is not null
  ) else '{}'::jsonb end order by q.position), '[]'::jsonb)
  into v_results
  from jsonb_array_elements(v_session.questions) with ordinality q(question, position)
  cross join lateral (
    select jsonb_object_agg(option_id, vote_count) as counts
    from (
      select option_id, count(*) as vote_count from app_private.live_survey_votes
      where session_id = p_session_id and step = q.position - 1
      group by option_id
    ) t
  ) totals
  where (v_closed and q.position <= v_session.step + 1) or q.position = v_session.step + 1;

  return jsonb_build_object(
    'id', v_session.id, 'surveyId', v_session.survey_id, 'title', v_session.title,
    'status', case when v_closed then 'closed' when v_session.step = -1 then 'lobby' else 'question' end,
    'step', v_session.step, 'questionCount', jsonb_array_length(v_session.questions),
    'reactionKey', case when not v_closed then v_session.reaction_key end,
    'reactionCounts', case when not v_closed and v_session.step >= 0 and v_session.reaction_key is not null then (
      select coalesce(jsonb_object_agg(t.emoji, t.total), '{}'::jsonb)
      from (
        select c.key as emoji, sum(c.value::integer) as total
        from app_private.live_survey_reactions r
        cross join lateral jsonb_each_text(r.counts) c
        where r.session_id = p_session_id
        group by c.key
      ) t
    ) end,
    'results', v_results, 'moderateText', v_session.moderate_text
  );
end;
$$;

create or replace function app_private.get_live_survey_status(p_session_id uuid, p_voter_key uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', s.title, 'step', s.step, 'questionCount', jsonb_array_length(s.questions),
    'status', state.status, 'privacy', s.privacy,
    'question', case when state.status = 'question' then s.questions -> s.step end,
    'reactionKey', case when state.status = 'question' then s.reaction_key end,
    'moderateText', s.moderate_text,
    'textSubmitted', state.status = 'question' and exists (
      select 1 from app_private.live_survey_text_answers a
      where a.session_id = s.id and a.step = s.step
        and a.voter_hash = app_private.live_survey_voter_hash(s.id, s.step, p_voter_key)
    ),
    'selectedOptionId', case when state.status = 'question' then (
      select v.option_id from app_private.live_survey_votes v
      where v.session_id = s.id and v.step = s.step
        and v.voter_hash = app_private.live_survey_voter_hash(s.id, s.step, p_voter_key)
    ) end
  )
  from app_private.live_survey_sessions s
  cross join lateral (
    select case
      when s.closed_at is not null or s.expires_at <= statement_timestamp() then 'closed'
      when s.step = -1 then 'lobby' else 'question'
    end as status
  ) state
  where s.id = p_session_id and s.purge_at > statement_timestamp();
$$;

create function app_private.set_live_survey_reactions(p_session_id uuid, p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_survey_id uuid;
begin
  select survey_id into v_survey_id from app_private.live_survey_sessions where id = p_session_id;
  if auth.uid() is null or not found or not app_private.can_host_live_survey(v_survey_id) then
    raise exception 'Du har ikke tilgang til å styre denne liveøkten.';
  end if;

  update app_private.live_survey_sessions
  set reaction_key = case when p_enabled then coalesce(reaction_key, gen_random_uuid()) end
  where id = p_session_id and closed_at is null and expires_at > clock_timestamp()
    and p_enabled is not null;
  if not found then
    raise exception 'Liveøkten er avsluttet.';
  end if;
  return app_private.get_live_survey_host(p_session_id);
end;
$$;

create function app_private.send_live_survey_reactions(
  p_session_id uuid, p_step integer, p_voter_key uuid, p_reaction_key uuid, p_reactions text[]
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_hash bytea := app_private.live_survey_voter_hash(p_session_id, p_step, p_voter_key);
begin
  if v_hash is null or p_reaction_key is null or p_step < 0
    or p_reactions is null or cardinality(p_reactions) not between 1 and 12
    or array_ndims(p_reactions) <> 1
    or not (p_reactions <@ array['clap', 'heart', 'laugh', 'like', 'wow', 'fire', 'party']) then
    return false;
  end if;

  -- Serialize with a slide change or toggle, without blocking other voters.
  perform 1 from app_private.live_survey_sessions s
  where s.id = p_session_id and s.step = p_step and s.reaction_key = p_reaction_key
    and s.closed_at is null and s.expires_at > clock_timestamp()
  for share;
  if not found then return false; end if;

  if not exists (
    select 1 from app_private.live_survey_votes
    where session_id = p_session_id and step = p_step and voter_hash = v_hash
  ) and not exists (
    select 1 from app_private.live_survey_text_answers
    where session_id = p_session_id and step = p_step and voter_hash = v_hash
  ) then return false; end if;

  insert into app_private.live_survey_reactions as r (session_id, sender_hash, counts)
  values (
    p_session_id,
    app_private.live_survey_voter_hash(p_reaction_key, p_step, p_voter_key),
    (select jsonb_object_agg(emoji, n) from (
      select emoji, count(*) as n from unnest(p_reactions) emoji group by emoji
    ) batch)
  )
  on conflict (session_id, sender_hash) do update
    set sent_at = excluded.sent_at,
        counts = r.counts || (
          select jsonb_object_agg(c.key, coalesce((r.counts ->> c.key)::integer, 0) + c.value::integer)
          from jsonb_each_text(excluded.counts) c
        )
    where r.sent_at <= excluded.sent_at - interval '600 milliseconds';
  return found;
end;
$$;

create function public.set_live_survey_reactions(p_session_id uuid, p_enabled boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.set_live_survey_reactions(p_session_id, p_enabled); $$;

create function public.send_live_survey_reactions(
  p_session_id uuid, p_step integer, p_voter_key uuid, p_reaction_key uuid, p_reactions text[]
)
returns boolean language sql security invoker set search_path = ''
as $$ select app_private.send_live_survey_reactions(p_session_id, p_step, p_voter_key, p_reaction_key, p_reactions); $$;

revoke execute on function
  app_private.set_live_survey_reactions(uuid, boolean), public.set_live_survey_reactions(uuid, boolean),
  app_private.send_live_survey_reactions(uuid, integer, uuid, uuid, text[]),
  public.send_live_survey_reactions(uuid, integer, uuid, uuid, text[])
from public, anon, authenticated, service_role;
grant execute on function
  app_private.set_live_survey_reactions(uuid, boolean), public.set_live_survey_reactions(uuid, boolean)
to authenticated;
grant execute on function
  app_private.send_live_survey_reactions(uuid, integer, uuid, uuid, text[]),
  public.send_live_survey_reactions(uuid, integer, uuid, uuid, text[])
to anon;
