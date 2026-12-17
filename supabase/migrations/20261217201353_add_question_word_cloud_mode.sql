-- Preserve existing clouds without rewriting historical answers or sessions.
create type public.word_cloud_mode as enum ('answers', 'words');
grant usage on type public.word_cloud_mode to anon, authenticated, service_role;
alter table public.questions add column word_cloud_mode public.word_cloud_mode not null default 'words';
alter table public.questions alter column word_cloud_mode set default 'answers';
grant select (word_cloud_mode) on public.questions to anon;
-- As with chart colors, managers may change the presentation after responses.
grant update (word_cloud_mode) on public.questions to authenticated;

-- Save the mode atomically under the existing draft and version checks.
create function app_private.update_survey_question(
  p_survey_id uuid,
  p_question_id uuid,
  p_expected_updated_at timestamptz,
  p_type public.question_type,
  p_prompt text,
  p_description text,
  p_is_required boolean,
  p_allow_multiple boolean,
  p_scale_min integer,
  p_scale_max integer,
  p_scale_variant public.question_scale_variant,
  p_options jsonb,
  p_scale_opt_out public.scale_opt_out,
  p_word_cloud_mode public.word_cloud_mode
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status public.survey_status;
  v_question public.questions%rowtype;
  v_labels text[];
begin
  if auth.uid() is null or not app_private.can_manage_survey(p_survey_id)
    or not exists (
      select 1 from public.accounts
      where id = app_private.current_account_id() and status = 'active'
    ) then
    raise exception 'Du har ikke tilgang til å redigere dette skjemaet.';
  end if;

  -- Serialize with publication, live session starts and first responses.
  select status into v_status from public.surveys where id = p_survey_id for update;
  if v_status is distinct from 'draft'
    or exists (select 1 from app_private.answered_surveys where survey_id = p_survey_id)
    or exists (
      select 1 from app_private.live_survey_sessions
      where survey_id = p_survey_id and closed_at is null and expires_at > clock_timestamp()
    ) then
    raise exception 'Bare utkast uten svar eller aktiv liveøkt kan redigeres.';
  end if;

  select * into v_question from public.questions
  where id = p_question_id and survey_id = p_survey_id for update;
  if not found or v_question.updated_at is distinct from p_expected_updated_at then
    raise exception 'Spørsmålet er endret eller slettet. Last inn skjemaet på nytt.';
  end if;

  if p_type is null or p_type not in ('free_text', 'multiple_choice', 'likert_scale')
    or nullif(btrim(p_prompt), '') is null or p_is_required is null then
    raise exception 'Kontroller spørsmålstype og spørsmålstekst.';
  end if;
  if p_type = 'likert_scale' and (
    p_scale_variant is null or p_scale_min is null or p_scale_max is null
    or p_scale_min < 0 or p_scale_max > 10 or p_scale_min >= p_scale_max
    or (p_scale_variant = 'stars' and (p_scale_min <> 1 or p_scale_max <> 5))
    or (p_scale_variant = 'nps' and (p_scale_min <> 0 or p_scale_max <> 10))
  ) then
    raise exception 'Kontroller verdiene for skalaen.';
  end if;

  if p_type = 'multiple_choice' then
    select array_agg(btrim(item->>'label') order by pos) into v_labels
    from jsonb_array_elements(p_options) with ordinality as options(item, pos);
    if coalesce(cardinality(v_labels), 0) < 2 or '' = any(v_labels)
      or cardinality(v_labels) <> (select count(distinct label) from unnest(v_labels) as t(label)) then
      raise exception 'Flervalgsspørsmål må ha minst to ulike alternativer.';
    end if;
  end if;

  update public.questions set
    type = p_type,
    prompt = btrim(p_prompt),
    description = nullif(btrim(p_description), ''),
    is_required = p_is_required,
    allow_multiple = p_type = 'multiple_choice' and p_allow_multiple,
    scale_min = case when p_type = 'likert_scale' then p_scale_min end,
    scale_max = case when p_type = 'likert_scale' then p_scale_max end,
    scale_variant = case when p_type = 'likert_scale' then p_scale_variant end,
    scale_opt_out = case when p_type = 'likert_scale' then p_scale_opt_out end,
    word_cloud_mode = case
      when p_type <> 'free_text' then 'answers'::public.word_cloud_mode
      when p_word_cloud_mode is not null then p_word_cloud_mode
      when type = 'free_text' then word_cloud_mode
      else 'answers'::public.word_cloud_mode
    end,
    visualization_type = case
      when p_type = 'free_text' and type <> 'free_text' then 'word_cloud'
      when p_type <> 'free_text' and type = 'free_text' then 'bar'
      else visualization_type
    end
  where id = p_question_id;

  -- Keep the existing option IDs and values when only the question changed.
  if v_labels is distinct from (
    select array_agg(label order by sort_order) from public.question_options
    where question_id = p_question_id
  ) then
    delete from public.question_options where question_id = p_question_id;
    if p_type = 'multiple_choice' then
      insert into public.question_options (question_id, label, value, sort_order)
      select p_question_id, btrim(item->>'label'), item->>'value', pos - 1
      from jsonb_array_elements(p_options) with ordinality as options(item, pos);
    end if;
  end if;
end;
$$;

create function public.update_survey_question(
  p_survey_id uuid,
  p_question_id uuid,
  p_expected_updated_at timestamptz,
  p_type public.question_type,
  p_prompt text,
  p_description text,
  p_is_required boolean,
  p_allow_multiple boolean,
  p_scale_min integer,
  p_scale_max integer,
  p_scale_variant public.question_scale_variant,
  p_options jsonb,
  p_scale_opt_out public.scale_opt_out,
  p_word_cloud_mode public.word_cloud_mode
)
returns void
language sql security invoker
set search_path = ''
as $$
  select app_private.update_survey_question(
    p_survey_id, p_question_id, p_expected_updated_at, p_type, p_prompt,
    p_description, p_is_required, p_allow_multiple, p_scale_min, p_scale_max,
    p_scale_variant, p_options, p_scale_opt_out, p_word_cloud_mode
  );
$$;

revoke all on function
  app_private.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out, public.word_cloud_mode),
  public.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out, public.word_cloud_mode)
  from public, anon, authenticated, service_role;
grant execute on function
  app_private.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out, public.word_cloud_mode),
  public.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out, public.word_cloud_mode)
  to authenticated;

-- Both previous signatures still work. Preserve the mode on older clients.
create or replace function app_private.update_survey_question(
  p_survey_id uuid,
  p_question_id uuid,
  p_expected_updated_at timestamptz,
  p_type public.question_type,
  p_prompt text,
  p_description text,
  p_is_required boolean,
  p_allow_multiple boolean,
  p_scale_min integer,
  p_scale_max integer,
  p_scale_variant public.question_scale_variant,
  p_options jsonb,
  p_scale_opt_out public.scale_opt_out
)
returns void
language sql security invoker
set search_path = ''
as $$
  select app_private.update_survey_question(
    p_survey_id, p_question_id, p_expected_updated_at, p_type, p_prompt,
    p_description, p_is_required, p_allow_multiple, p_scale_min, p_scale_max,
    p_scale_variant, p_options, p_scale_opt_out, null
  );
$$;

-- Repeated surveys keep each question's display preference.
create or replace function app_private.repeat_survey_once(p_survey_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_source public.surveys%rowtype;
  v_source_section public.survey_sections%rowtype;
  v_source_question public.questions%rowtype;
  v_new_survey_id uuid;
  v_new_section_id uuid;
  v_new_question_id uuid;
  v_section_id_map jsonb := '{}'::jsonb;
begin
  if p_survey_id is null then
    raise exception 'Survey id is required.';
  end if;

  v_account_id := app_private.current_account_id();

  if v_account_id is null then
    raise exception 'Account is not initialized.';
  end if;

  select *
    into v_source
  from public.surveys
  where id = p_survey_id;

  if not found or not app_private.can_read_survey(p_survey_id) then
    raise exception 'Survey not found or not readable by current account.';
  end if;

  if not app_private.can_create_survey(
    v_account_id,
    v_source.workspace_id,
    v_source.visibility
  ) then
    raise exception 'Current account cannot repeat this survey.';
  end if;

  insert into public.surveys (
    owner_account_id,
    workspace_id,
    visibility,
    title,
    description,
    slug,
    status,
    response_mode,
    starts_at,
    ends_at,
    published_at,
    closed_at,
    repeated_from_survey_id
  )
  values (
    v_account_id,
    v_source.workspace_id,
    v_source.visibility,
    v_source.title,
    v_source.description,
    app_private.create_survey_slug(v_source.title),
    'draft'::public.survey_status,
    v_source.response_mode,
    v_source.starts_at,
    v_source.ends_at,
    null,
    null,
    v_source.id
  )
  returning id into v_new_survey_id;

  for v_source_section in
    select *
    from public.survey_sections
    where survey_id = p_survey_id
    order by sort_order
  loop
    insert into public.survey_sections (
      survey_id,
      title,
      description,
      sort_order
    )
    values (
      v_new_survey_id,
      v_source_section.title,
      v_source_section.description,
      v_source_section.sort_order
    )
    returning id into v_new_section_id;

    v_section_id_map := v_section_id_map || jsonb_build_object(
      v_source_section.id::text,
      v_new_section_id::text
    );
  end loop;

  for v_source_question in
    select *
    from public.questions
    where survey_id = p_survey_id
    order by sort_order
  loop
    insert into public.questions (
      survey_id,
      section_id,
      type,
      prompt,
      description,
      is_required,
      allow_multiple,
      scale_min,
      scale_max,
      scale_variant,
      scale_opt_out,
      sort_order,
      word_cloud_mode,
      visualization_type,
      visualization_color_mode
    )
    values (
      v_new_survey_id,
      case
        when v_source_question.section_id is null then null
        else (v_section_id_map ->> v_source_question.section_id::text)::uuid
      end,
      v_source_question.type,
      v_source_question.prompt,
      v_source_question.description,
      v_source_question.is_required,
      v_source_question.allow_multiple,
      v_source_question.scale_min,
      v_source_question.scale_max,
      v_source_question.scale_variant,
      v_source_question.scale_opt_out,
      v_source_question.sort_order,
      v_source_question.word_cloud_mode,
      v_source_question.visualization_type,
      v_source_question.visualization_color_mode
    )
    returning id into v_new_question_id;

    insert into public.question_options (
      question_id,
      label,
      value,
      sort_order
    )
    select
      v_new_question_id,
      label,
      value,
      sort_order
    from public.question_options
    where question_id = v_source_question.id
    order by sort_order;
  end loop;

  return v_new_survey_id;
end;
$$;

-- Snapshot the mode with the question so later edits never alter past sessions.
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

-- A live change belongs to this session and step, including its summary.
create function app_private.set_live_survey_word_cloud_mode(
  p_session_id uuid, p_step integer, p_mode public.word_cloud_mode
)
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
  set questions = jsonb_set(questions, array[p_step::text, 'wordCloudMode'], to_jsonb(p_mode))
  where id = p_session_id and closed_at is null and expires_at > clock_timestamp()
    and step = p_step and p_step >= 0 and p_mode is not null
    and questions -> p_step ->> 'type' = 'free_text';
  if not found then
    raise exception 'Denne ordskyen er ikke aktiv lenger.';
  end if;
  return app_private.get_live_survey_host(p_session_id);
end;
$$;

create function public.set_live_survey_word_cloud_mode(
  p_session_id uuid, p_step integer, p_mode public.word_cloud_mode
)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.set_live_survey_word_cloud_mode(p_session_id, p_step, p_mode); $$;

revoke execute on function
  app_private.set_live_survey_word_cloud_mode(uuid, integer, public.word_cloud_mode),
  public.set_live_survey_word_cloud_mode(uuid, integer, public.word_cloud_mode)
from public, anon, authenticated, service_role;
grant execute on function
  app_private.set_live_survey_word_cloud_mode(uuid, integer, public.word_cloud_mode),
  public.set_live_survey_word_cloud_mode(uuid, integer, public.word_cloud_mode)
to authenticated;
