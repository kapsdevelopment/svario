-- Only new rooms receive the new retention period. Preserve each previous
-- room's notice, purge date, answers and snapshot of the questionnaire.
create or replace function app_private.start_live_survey(p_survey_id uuid, p_moderate_text boolean)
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

  if (v_survey.status <> 'published' and not (v_survey.live_only and v_survey.status in ('draft', 'closed')))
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
      'wordCloudMode', case when q.type = 'free_text' then q.word_cloud_mode end,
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
  elsif v_survey.live_only and v_survey.status = 'closed' then
    -- Starting a new room never reopens the old QR code or a public survey link.
    update public.surveys set status = 'published', closed_at = null where id = p_survey_id;
  end if;

  v_expires_at := least(v_now + interval '8 hours', v_survey.ends_at);
  v_retention_days := case when v_privacy.enabled then least(730, v_privacy.retention_days) else 730 end;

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

-- One lookup for a dashboard, or the full retained history of one survey.
-- Never return question text, votes, rejected entries or participant identifiers here.
create function app_private.live_round_summaries(p_ids uuid[], p_latest_only boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'surveyId', r.survey_id, 'createdAt', r.created_at,
    'endedAt', coalesce(r.closed_at, case when r.expires_at <= statement_timestamp() then r.expires_at end),
    'purgeAt', r.purge_at, 'moderateText', r.moderate_text,
    'status', case
      when r.closed_at is not null or r.expires_at <= statement_timestamp() then 'closed'
      when r.step = -1 then 'lobby' else 'question'
    end,
    'hasAnswers', (
      exists (select 1 from app_private.live_survey_votes v where v.session_id = r.id)
      or exists (select 1 from app_private.live_survey_text_answers t where t.session_id = r.id and t.approved)
    )
  ) order by r.created_at desc), '[]'::jsonb)
  from public.surveys s
  cross join lateral (
    select l.id, l.survey_id, l.created_at, l.closed_at, l.expires_at,
           l.purge_at, l.moderate_text, l.step
    from app_private.live_survey_sessions l
    where l.survey_id = s.id and l.purge_at > statement_timestamp()
    order by l.created_at desc
    limit case when p_latest_only then 1 end
  ) r
  where s.id = any(p_ids) and app_private.can_host_live_survey(s.id);
$$;

create function public.latest_live_survey_sessions(p_survey_ids uuid[])
returns jsonb language sql stable security invoker set search_path = ''
as $$ select app_private.live_round_summaries(p_survey_ids, true); $$;

revoke all on function app_private.live_round_summaries(uuid[], boolean),
  public.latest_live_survey_sessions(uuid[]) from public, anon, authenticated, service_role;
grant execute on function app_private.live_round_summaries(uuid[], boolean),
  public.latest_live_survey_sessions(uuid[]) to authenticated;

create or replace function app_private.list_live_survey_sessions(p_survey_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app_private.can_host_live_survey(p_survey_id) then
    raise exception 'Du har ikke tilgang til å se liveøkter for dette skjemaet.';
  end if;
  return app_private.live_round_summaries(array[p_survey_id], false);
end;
$$;
