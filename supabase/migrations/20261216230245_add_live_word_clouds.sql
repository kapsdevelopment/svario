-- NULL for sessions without text questions. The moderation choice is frozen at start.
alter table app_private.live_survey_sessions add column moderate_text boolean;

-- Keep unreviewed text out of the vote API. After a rejection only the receipt
-- remains, so the same browser cannot resubmit or learn the moderation decision.
create table app_private.live_survey_text_answers (
  id uuid primary key default extensions.gen_random_uuid(),
  session_id uuid not null references app_private.live_survey_sessions(id) on delete cascade,
  step integer not null,
  voter_hash bytea not null,
  answer text check (char_length(answer) between 1 and 140),
  approved boolean not null,
  received_at timestamptz not null default clock_timestamp(),
  unique (session_id, step, voter_hash),
  check (not approved or answer is not null)
);

alter table app_private.live_survey_text_answers enable row level security;
revoke all on app_private.live_survey_text_answers from public, anon, authenticated, service_role;

create trigger live_survey_text_record_response
after insert on app_private.live_survey_text_answers
for each row execute function app_private.record_live_survey_response();

create function app_private.start_live_survey(p_survey_id uuid, p_moderate_text boolean)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_survey public.surveys%rowtype;
  v_privacy public.survey_privacy_settings%rowtype;
  v_questions jsonb;
  v_supported boolean;
  v_session_id uuid;
  v_now timestamptz := statement_timestamp();
  v_expires_at timestamptz;
  v_retention_days integer;
begin
  if not app_private.can_host_live_survey(p_survey_id) then
    raise exception 'Du har ikke tilgang til å styre liveøkter for dette skjemaet.';
  end if;

  -- Serialize starts for the same survey and return the existing room on retry.
  select * into v_survey from public.surveys where id = p_survey_id for no key update;
  if not found then
    raise exception 'Fant ikke skjemaet.';
  end if;

  select id into v_session_id from app_private.live_survey_sessions
  where survey_id = p_survey_id and closed_at is null and expires_at > v_now;
  if found then
    return v_session_id;
  end if;

  if (v_survey.status <> 'published' and not (v_survey.live_only and v_survey.status = 'draft'))
    or v_survey.response_mode <> 'anonymous'
    or v_survey.starts_at > v_now or v_survey.ends_at <= v_now then
    raise exception 'Liveøkter krever et publisert, åpent skjema med anonyme svar.';
  end if;

  select * into v_privacy from public.survey_privacy_settings where survey_id = p_survey_id;
  if v_privacy.enabled and (v_privacy.personal_data_expected or v_privacy.legal_basis = 'consent') then
    raise exception 'Liveøkter støtter skjema uten personopplysninger eller krav om samtykke.';
  end if;

  select
    jsonb_agg(jsonb_build_object(
      'id', q.id, 'type', q.type, 'prompt', q.prompt, 'description', q.description,
      'chartType', case when q.visualization_type = 'pie' then 'pie' else 'bar' end,
      'colorMode', q.visualization_color_mode,
      'scaleVariant', q.scale_variant,
      'options', coalesce(choices.options, '[]'::jsonb)
    ) order by ss.sort_order nulls last, q.sort_order),
    bool_and(
      q.type = 'free_text' or (
        choices.option_count >= 2
        and (q.type = 'likert_scale' or (q.type = 'multiple_choice' and not q.allow_multiple))
      )
    )
  into v_questions, v_supported
  from public.questions q
  left join public.survey_sections ss on ss.id = q.section_id
  cross join lateral (
    select jsonb_agg(entry.option order by entry.sort_order) as options, count(*) as option_count
    from (
      select jsonb_build_object('id', o.id, 'label', o.label) as option, o.sort_order
      from public.question_options o
      where q.type = 'multiple_choice' and o.question_id = q.id

      union all

      -- Freeze the numeric choices so the existing vote RPC validates them by ID.
      select jsonb_build_object(
        'id', extensions.gen_random_uuid(), 'label', scale.value::text, 'value', scale.value
      ), scale.value
      from generate_series(q.scale_min::integer, q.scale_max::integer) as scale(value)
      where q.type = 'likert_scale'

      union all

      -- Freeze the non-numeric choice in the session, with its own vote ID.
      select jsonb_build_object(
        'id', extensions.gen_random_uuid(), 'value', q.scale_opt_out,
        'label', case q.scale_opt_out
          when 'dont_know' then 'Vet ikke'
          when 'not_applicable' then 'Ikke relevant'
          when 'no_opinion' then 'Ingen mening'
        end
      ), q.scale_max + 1
      where q.type = 'likert_scale' and q.scale_opt_out is not null
    ) entry
  ) choices
  where q.survey_id = p_survey_id;

  if v_questions is null or jsonb_array_length(v_questions) > 250 then
    raise exception 'Liveøkter krever mellom 1 og 250 spørsmål.';
  end if;
  if not v_supported then
    raise exception 'Bruk fritekst, skala eller flervalg med minst to svaralternativer og «Flere valg» avslått.';
  end if;

  if v_survey.status = 'draft' then
    perform app_private.publish_survey(v_survey.id);
  end if;

  v_expires_at := least(v_now + interval '8 hours', v_survey.ends_at);
  v_retention_days := case when v_privacy.enabled then least(30, v_privacy.retention_days) else 30 end;

  update app_private.live_survey_sessions set closed_at = expires_at
  where survey_id = p_survey_id and closed_at is null and expires_at <= v_now;

  insert into app_private.live_survey_sessions (
    survey_id, title, questions, moderate_text, privacy, expires_at, purge_at
  ) values (
    p_survey_id, v_survey.title, v_questions,
    case when v_questions @> '[{"type":"free_text"}]'::jsonb then coalesce(p_moderate_text, true) end,
    jsonb_build_object(
      'retentionDays', v_retention_days,
      'controllerName', case when v_privacy.enabled then v_privacy.controller_name end,
      'controllerContact', case when v_privacy.enabled then v_privacy.controller_contact end,
      'purpose', case when v_privacy.enabled then v_privacy.purpose end,
      'legalBasis', case when v_privacy.enabled then v_privacy.legal_basis end,
      'respondentNotice', case when v_privacy.enabled then v_privacy.respondent_notice end
    ), v_expires_at, v_now + make_interval(days => v_retention_days)
  ) returning id into v_session_id;

  return v_session_id;
end;
$$;

-- Existing one-argument clients use the safe default. A second start returns
-- the existing session without changing its moderation setting.
create or replace function app_private.start_live_survey(p_survey_id uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select app_private.start_live_survey(p_survey_id, true); $$;

create function public.start_live_survey(p_survey_id uuid, p_moderate_text boolean)
returns uuid language sql security invoker set search_path = ''
as $$ select app_private.start_live_survey(p_survey_id, p_moderate_text); $$;

create or replace function app_private.list_live_survey_sessions(p_survey_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app_private.can_host_live_survey(p_survey_id) then
    raise exception 'Du har ikke tilgang til å se liveøkter for dette skjemaet.';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'createdAt', s.created_at, 'moderateText', s.moderate_text,
      'status', case
        when s.closed_at is not null or s.expires_at <= statement_timestamp() then 'closed'
        when s.step = -1 then 'lobby' else 'question'
      end
    ) order by s.created_at desc)
    from (
      select * from app_private.live_survey_sessions
      where survey_id = p_survey_id and purge_at > statement_timestamp()
      order by created_at desc limit 10
    ) s
  ), '[]'::jsonb);
end;
$$;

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

create function app_private.advance_live_survey(
  p_session_id uuid, p_step integer, p_finish boolean, p_discard_pending boolean
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_session app_private.live_survey_sessions%rowtype;
begin
  select * into v_session from app_private.live_survey_sessions where id = p_session_id;
  if not found or not app_private.can_host_live_survey(v_session.survey_id) then
    raise exception 'Du har ikke tilgang til å styre denne liveøkten.';
  end if;

  select * into v_session from app_private.live_survey_sessions where id = p_session_id for no key update;
  if not found or v_session.closed_at is not null or v_session.expires_at <= clock_timestamp() then
    raise exception 'Liveøkten er avsluttet.';
  end if;
  if p_step is distinct from v_session.step then
    raise exception 'Liveøkten har gått videre. Se gjeldende spørsmål og prøv igjen.';
  end if;

  -- An answer can arrive after the presenter's last poll. Under the same lock
  -- as the step change, return the updated slide until the host confirms.
  if v_session.moderate_text and v_session.step >= 0
    and v_session.questions -> v_session.step ->> 'type' = 'free_text' then
    if p_discard_pending is not true and exists (
      select 1 from app_private.live_survey_text_answers
      where session_id = p_session_id and step = p_step and not approved and answer is not null
    ) then
      return app_private.get_live_survey_host(p_session_id);
    end if;
    delete from app_private.live_survey_text_answers
    where session_id = p_session_id and step = p_step and not approved;
  end if;

  if p_finish or v_session.step + 1 >= jsonb_array_length(v_session.questions) then
    update app_private.live_survey_sessions set closed_at = clock_timestamp() where id = p_session_id;
  else
    update app_private.live_survey_sessions set step = step + 1 where id = p_session_id;
  end if;

  return app_private.get_live_survey_host(p_session_id);
end;
$$;

create or replace function app_private.advance_live_survey(p_session_id uuid, p_step integer, p_finish boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.advance_live_survey(p_session_id, p_step, p_finish, false); $$;

create function public.advance_live_survey(
  p_session_id uuid, p_step integer, p_finish boolean, p_discard_pending boolean
)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.advance_live_survey(p_session_id, p_step, p_finish, p_discard_pending); $$;

create function app_private.submit_live_survey_text(
  p_session_id uuid, p_step integer, p_question_id uuid, p_text text, p_voter_key uuid
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_session app_private.live_survey_sessions%rowtype;
  v_hash bytea := app_private.live_survey_voter_hash(p_session_id, p_step, p_voter_key);
  v_text text := regexp_replace(p_text, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if v_hash is null or p_step < 0 or p_question_id is null or v_text is null
    or char_length(v_text) not between 1 and 140 or v_text !~ '[[:alpha:]]' then
    raise exception 'Skriv et svar med bokstaver og maks 140 tegn.';
  end if;

  select * into v_session from app_private.live_survey_sessions
  where id = p_session_id for share;
  if not found or v_session.closed_at is not null or v_session.expires_at <= clock_timestamp()
    or v_session.step <> p_step then
    raise exception 'Spørsmålet er stengt for svar.';
  end if;
  if (v_session.questions -> p_step ->> 'id')::uuid is distinct from p_question_id
    or v_session.questions -> p_step ->> 'type' is distinct from 'free_text' then
    raise exception 'Svaret hører ikke til dette spørsmålet.';
  end if;

  insert into app_private.live_survey_text_answers (session_id, step, voter_hash, answer, approved)
  values (p_session_id, p_step, v_hash, v_text, v_session.moderate_text is false)
  on conflict (session_id, step, voter_hash) do nothing;
  return true;
end;
$$;

-- Only this endpoint exposes pending submissions, never the presenter or participant APIs.
create function app_private.get_live_survey_moderation(p_session_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_session app_private.live_survey_sessions%rowtype;
  v_closed boolean;
  v_question jsonb;
begin
  select * into v_session from app_private.live_survey_sessions
  where id = p_session_id and moderate_text is not null and purge_at > statement_timestamp();
  if not found or not app_private.can_host_live_survey(v_session.survey_id) then
    return null;
  end if;

  v_closed := v_session.closed_at is not null or v_session.expires_at <= statement_timestamp();
  if not v_closed and v_session.step >= 0 then
    v_question := v_session.questions -> v_session.step;
  end if;

  return jsonb_build_object(
    'title', v_session.title, 'surveyId', v_session.survey_id, 'step', v_session.step,
    'closed', v_closed, 'moderateText', v_session.moderate_text,
    'prompt', case when v_question ->> 'type' = 'free_text' then v_question ->> 'prompt' end,
    'answers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'text', a.answer, 'approved', a.approved
      ) order by a.received_at, a.id)
      from app_private.live_survey_text_answers a
      where not v_closed and a.session_id = p_session_id and a.step = v_session.step and a.answer is not null
    ), '[]'::jsonb)
  );
end;
$$;

create function app_private.moderate_live_survey_text(
  p_session_id uuid, p_step integer, p_answer_id uuid, p_approve boolean
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_session app_private.live_survey_sessions%rowtype;
begin
  select * into v_session from app_private.live_survey_sessions
  where id = p_session_id and app_private.can_host_live_survey(survey_id) for share;
  if not found or v_session.closed_at is not null or v_session.expires_at <= clock_timestamp()
    or v_session.step is distinct from p_step or p_approve is null then
    raise exception 'Du kan ikke moderere dette spørsmålet.';
  end if;

  update app_private.live_survey_text_answers
  set answer = case when p_approve then answer end, approved = p_approve
  where session_id = p_session_id and step = p_step and id = p_answer_id and answer is not null;
  if not found then
    raise exception 'Svaret er ikke lenger tilgjengelig.';
  end if;
  return true;
end;
$$;

create function public.submit_live_survey_text(
  p_session_id uuid, p_step integer, p_question_id uuid, p_text text, p_voter_key uuid
)
returns boolean language sql security invoker set search_path = ''
as $$ select app_private.submit_live_survey_text(p_session_id, p_step, p_question_id, p_text, p_voter_key); $$;

create function public.get_live_survey_moderation(p_session_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select app_private.get_live_survey_moderation(p_session_id); $$;

create function public.moderate_live_survey_text(
  p_session_id uuid, p_step integer, p_answer_id uuid, p_approve boolean
)
returns boolean language sql security invoker set search_path = ''
as $$ select app_private.moderate_live_survey_text(p_session_id, p_step, p_answer_id, p_approve); $$;

revoke execute on function
  app_private.advance_live_survey(uuid, integer, boolean, boolean),
  public.advance_live_survey(uuid, integer, boolean, boolean),
  app_private.start_live_survey(uuid, boolean), public.start_live_survey(uuid, boolean),
  app_private.get_live_survey_moderation(uuid), public.get_live_survey_moderation(uuid),
  app_private.moderate_live_survey_text(uuid, integer, uuid, boolean),
  public.moderate_live_survey_text(uuid, integer, uuid, boolean),
  app_private.submit_live_survey_text(uuid, integer, uuid, text, uuid),
  public.submit_live_survey_text(uuid, integer, uuid, text, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  app_private.advance_live_survey(uuid, integer, boolean, boolean),
  public.advance_live_survey(uuid, integer, boolean, boolean),
  app_private.start_live_survey(uuid, boolean), public.start_live_survey(uuid, boolean),
  app_private.get_live_survey_moderation(uuid), public.get_live_survey_moderation(uuid),
  app_private.moderate_live_survey_text(uuid, integer, uuid, boolean),
  public.moderate_live_survey_text(uuid, integer, uuid, boolean)
to authenticated;

grant execute on function
  app_private.submit_live_survey_text(uuid, integer, uuid, text, uuid),
  public.submit_live_survey_text(uuid, integer, uuid, text, uuid)
to anon;
