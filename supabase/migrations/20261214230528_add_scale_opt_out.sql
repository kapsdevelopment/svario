-- A non-numeric answer is neither a skipped question nor a score of zero.
create type public.scale_opt_out as enum ('dont_know', 'not_applicable', 'no_opinion');
grant usage on type public.scale_opt_out to anon, authenticated, service_role;

alter table public.questions
  add column scale_opt_out public.scale_opt_out,
  add constraint questions_scale_opt_out_requires_scale
    check (scale_opt_out is null or type = 'likert_scale');
grant select (scale_opt_out) on public.questions to anon;

alter table public.answers
  add column scale_opt_out public.scale_opt_out,
  add constraint answers_scale_opt_out_exclusive
    check (scale_opt_out is null or (free_text is null and likert_value is null));

create or replace function app_private.prevent_question_changes_after_responses()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and app_private.survey_has_responses(old.survey_id) then
    raise exception 'Survey structure is locked because the survey has submitted responses.';
  end if;

  if tg_op = 'INSERT' and app_private.survey_has_responses(new.survey_id) then
    raise exception 'Survey structure is locked because the survey has submitted responses.';
  end if;

  if tg_op = 'UPDATE' and (
    app_private.survey_has_responses(old.survey_id)
    or app_private.survey_has_responses(new.survey_id)
  ) then
    if old.id is not distinct from new.id
      and old.survey_id is not distinct from new.survey_id
      and old.section_id is not distinct from new.section_id
      and old.type is not distinct from new.type
      and old.prompt is not distinct from new.prompt
      and old.description is not distinct from new.description
      and old.is_required is not distinct from new.is_required
      and old.allow_multiple is not distinct from new.allow_multiple
      and old.scale_min is not distinct from new.scale_min
      and old.scale_max is not distinct from new.scale_max
      and old.scale_variant is not distinct from new.scale_variant
      and old.scale_opt_out is not distinct from new.scale_opt_out
      and old.sort_order is not distinct from new.sort_order
      and old.created_at is not distinct from new.created_at
    then
      return new;
    end if;

    raise exception 'Survey structure is locked because the survey has submitted responses.';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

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
  p_scale_opt_out public.scale_opt_out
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
  p_scale_opt_out public.scale_opt_out
)
returns void
language sql security invoker
set search_path = ''
as $$
  select app_private.update_survey_question(
    p_survey_id, p_question_id, p_expected_updated_at, p_type, p_prompt,
    p_description, p_is_required, p_allow_multiple, p_scale_min, p_scale_max,
    p_scale_variant, p_options, p_scale_opt_out
  );
$$;

revoke all on function
  app_private.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out),
  public.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out)
  from public, anon, authenticated, service_role;
grant execute on function
  app_private.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out),
  public.update_survey_question(uuid, uuid, timestamptz, public.question_type, text, text, boolean, boolean, integer, integer, public.question_scale_variant, jsonb, public.scale_opt_out)
  to authenticated;

-- Older clients omit the new argument. Preserve the setting on scale edits.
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
  p_options jsonb
)
returns void
language sql security invoker
set search_path = ''
as $$
  select app_private.update_survey_question(
    p_survey_id, p_question_id, p_expected_updated_at, p_type, p_prompt,
    p_description, p_is_required, p_allow_multiple, p_scale_min, p_scale_max,
    p_scale_variant, p_options,
    (select scale_opt_out from public.questions where id = p_question_id and survey_id = p_survey_id)
  );
$$;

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

create or replace function app_private.submit_survey_response(
  p_survey_slug text,
  p_answers jsonb,
  p_respondent_name text default null,
  p_respondent_email text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_privacy_consent_given boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_survey public.surveys%rowtype;
  v_privacy public.survey_privacy_settings%rowtype;
  v_response_id uuid;
  v_answer_id uuid;
  v_answer_item jsonb;
  v_answer_count integer;
  v_question public.questions%rowtype;
  v_question_id uuid;
  v_option_ids uuid[];
  v_option_count integer;
  v_free_text text;
  v_likert_value smallint;
  v_scale_min smallint;
  v_scale_max smallint;
  v_submitted_at timestamptz := now();
  v_seen_question_ids uuid[] := array[]::uuid[];
  v_answered_question_ids uuid[] := array[]::uuid[];
  v_missing_required_prompt text;
  v_respondent_name text := nullif(btrim(coalesce(p_respondent_name, '')), '');
  v_respondent_email text := nullif(lower(btrim(coalesce(p_respondent_email, ''))), '');
begin
  if p_survey_slug is null or btrim(p_survey_slug) = '' then
    raise exception 'Survey link is missing.';
  end if;

  if length(btrim(p_survey_slug)) > 100 then
    raise exception 'Survey link is too long.';
  end if;

  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
    raise exception 'Answers must be a JSON array.';
  end if;

  v_answer_count := jsonb_array_length(p_answers);

  if v_answer_count > 250 then
    raise exception 'A response can contain at most 250 answers.';
  end if;

  if octet_length(p_answers::text) > 1048576 then
    raise exception 'Response payload is too large.';
  end if;

  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object' then
    raise exception 'Metadata must be a JSON object.';
  end if;

  if octet_length(p_metadata::text) > 2048 then
    raise exception 'Metadata is too large.';
  end if;

  if v_respondent_name is not null and length(v_respondent_name) > 160 then
    raise exception 'Respondent name can be at most 160 characters.';
  end if;

  if v_respondent_email is not null and length(v_respondent_email) > 320 then
    raise exception 'Respondent email can be at most 320 characters.';
  end if;

  select s.*
    into v_survey
  from public.surveys s
  where s.slug = lower(btrim(p_survey_slug))
    and app_private.is_survey_publicly_answerable(s.id)
  limit 1;

  if not found then
    raise exception 'Survey is not available for responses.';
  end if;

  perform app_private.enforce_survey_submission_rate_limit(v_survey.id);

  select ps.*
    into v_privacy
  from public.survey_privacy_settings ps
  where ps.survey_id = v_survey.id;

  if coalesce(v_privacy.enabled, false)
     and v_privacy.legal_basis = 'consent'
     and not p_privacy_consent_given then
    raise exception 'Samtykke må bekreftes før svaret kan sendes inn.';
  end if;

  if v_survey.response_mode = 'identified'
     and v_respondent_name is null
     and v_respondent_email is null then
    raise exception 'Identified surveys require respondent name or email.';
  end if;

  if v_survey.response_mode = 'anonymous' then
    v_respondent_name := null;
    v_respondent_email := null;
  end if;

  insert into public.survey_responses (
    survey_id,
    response_mode,
    created_by_account_id,
    respondent_name,
    respondent_email,
    metadata,
    submitted_at,
    retention_due_at,
    privacy_consent_given_at,
    privacy_notice_snapshot
  )
  values (
    v_survey.id,
    v_survey.response_mode,
    case
      when v_survey.response_mode = 'identified'
        then app_private.current_account_id()
      else null
    end,
    v_respondent_name,
    v_respondent_email,
    app_private.normalize_response_metadata(p_metadata),
    v_submitted_at,
    case
      when coalesce(v_privacy.enabled, false)
           and v_privacy.retention_days is not null
        then v_submitted_at + make_interval(days => v_privacy.retention_days)
      else null
    end,
    case
      when coalesce(v_privacy.enabled, false)
           and v_privacy.legal_basis = 'consent'
           and p_privacy_consent_given
        then v_submitted_at
      else null
    end,
    app_private.build_privacy_notice_snapshot(v_privacy)
  )
  returning id into v_response_id;

  for v_answer_item in
    select value
    from jsonb_array_elements(p_answers)
  loop
    if jsonb_typeof(v_answer_item) <> 'object' then
      raise exception 'Each answer must be a JSON object.';
    end if;

    if v_answer_item->>'questionId' is null then
      raise exception 'Each answer must include a questionId.';
    end if;

    v_question_id := (v_answer_item->>'questionId')::uuid;

    if v_question_id = any(v_seen_question_ids) then
      raise exception 'Each question can only be answered once.';
    end if;

    v_seen_question_ids := array_append(v_seen_question_ids, v_question_id);

    select q.*
      into v_question
    from public.questions q
    where q.id = v_question_id
      and q.survey_id = v_survey.id;

    if not found then
      raise exception 'Answer references an unknown question.';
    end if;

    v_free_text := nullif(btrim(coalesce(v_answer_item->>'freeText', '')), '');
    v_likert_value := null;
    v_option_ids := array[]::uuid[];

    if v_free_text is not null and length(v_free_text) > 10000 then
      raise exception 'Free-text answers can be at most 10000 characters.';
    end if;

    if v_answer_item ? 'optionIds' then
      if jsonb_typeof(v_answer_item->'optionIds') <> 'array' then
        raise exception 'optionIds must be an array.';
      end if;

      select coalesce(array_agg(distinct option_id), array[]::uuid[])
        into v_option_ids
      from (
        select value::uuid as option_id
        from jsonb_array_elements_text(v_answer_item->'optionIds')
      ) selected_options;

      if cardinality(v_option_ids) > 100 then
        raise exception 'An answer can include at most 100 selected choices.';
      end if;
    end if;

    if v_answer_item ? 'likertValue'
       and v_answer_item->>'likertValue' is not null
       and btrim(v_answer_item->>'likertValue') <> '' then
      v_likert_value := (v_answer_item->>'likertValue')::smallint;
    end if;

    if v_answer_item->>'scaleOptOut' is not null then
      if v_question.type <> 'likert_scale' or v_question.scale_opt_out is null
        or v_answer_item->>'scaleOptOut' <> v_question.scale_opt_out::text
        or v_free_text is not null or v_likert_value is not null or cardinality(v_option_ids) > 0 then
        raise exception 'Ugyldig svaralternativ for skalaen.';
      end if;

      insert into public.answers (response_id, question_id, scale_opt_out)
      values (v_response_id, v_question.id, v_question.scale_opt_out);
      v_answered_question_ids := array_append(v_answered_question_ids, v_question.id);

    elsif v_question.type = 'free_text' then
      if v_likert_value is not null or cardinality(v_option_ids) > 0 then
        raise exception 'Free-text questions cannot include choices or scale values.';
      end if;

      if v_free_text is null then
        continue;
      end if;

      insert into public.answers (response_id, question_id, free_text)
      values (v_response_id, v_question.id, v_free_text);

      v_answered_question_ids := array_append(v_answered_question_ids, v_question.id);

    elsif v_question.type in ('likert_scale', 'likert_1_5') then
      if v_free_text is not null or cardinality(v_option_ids) > 0 then
        raise exception 'Scale questions cannot include free text or choices.';
      end if;

      if v_likert_value is null then
        continue;
      end if;

      v_scale_min := coalesce(v_question.scale_min, 1);
      v_scale_max := coalesce(v_question.scale_max, 5);

      if v_likert_value < v_scale_min or v_likert_value > v_scale_max then
        raise exception 'Scale values must be between % and %.', v_scale_min, v_scale_max;
      end if;

      insert into public.answers (response_id, question_id, likert_value)
      values (v_response_id, v_question.id, v_likert_value);

      v_answered_question_ids := array_append(v_answered_question_ids, v_question.id);

    elsif v_question.type = 'multiple_choice' then
      if v_free_text is not null or v_likert_value is not null then
        raise exception 'Choice questions cannot include free text or scale values.';
      end if;

      if cardinality(v_option_ids) = 0 then
        continue;
      end if;

      if not v_question.allow_multiple and cardinality(v_option_ids) > 1 then
        raise exception 'This question only allows one choice.';
      end if;

      select count(*)
        into v_option_count
      from public.question_options qo
      where qo.question_id = v_question.id
        and qo.id = any(v_option_ids);

      if v_option_count <> cardinality(v_option_ids) then
        raise exception 'Answer includes choices that do not belong to the question.';
      end if;

      insert into public.answers (response_id, question_id)
      values (v_response_id, v_question.id)
      returning id into v_answer_id;

      insert into public.answer_options (answer_id, option_id)
      select v_answer_id, option_id
      from unnest(v_option_ids) as option_id;

      v_answered_question_ids := array_append(v_answered_question_ids, v_question.id);

    else
      raise exception 'Unsupported question type.';
    end if;
  end loop;

  select q.prompt
    into v_missing_required_prompt
  from public.questions q
  where q.survey_id = v_survey.id
    and q.is_required
    and not (q.id = any(v_answered_question_ids))
  order by q.sort_order
  limit 1;

  if found then
    raise exception 'Missing required answer: %', v_missing_required_prompt;
  end if;

  return v_response_id;
end;
$$;

create or replace function app_private.start_live_survey(p_survey_id uuid)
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
      'id', q.id, 'prompt', q.prompt, 'description', q.description,
      'chartType', case when q.visualization_type = 'pie' then 'pie' else 'bar' end,
      'colorMode', q.visualization_color_mode,
      'scaleVariant', q.scale_variant,
      'options', choices.options
    ) order by ss.sort_order nulls last, q.sort_order),
    bool_and(
      choices.option_count >= 2
      and (q.type = 'likert_scale' or (q.type = 'multiple_choice' and not q.allow_multiple))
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
      where q.scale_opt_out is not null
    ) entry
  ) choices
  where q.survey_id = p_survey_id;

  if v_questions is null or jsonb_array_length(v_questions) > 250 then
    raise exception 'Liveøkter krever mellom 1 og 250 spørsmål.';
  end if;
  if not v_supported then
    raise exception 'Bruk skala eller flervalg med minst to svaralternativer og «Flere valg» avslått.';
  end if;

  if v_survey.status = 'draft' then
    perform app_private.publish_survey(v_survey.id);
  end if;

  v_expires_at := least(v_now + interval '8 hours', v_survey.ends_at);
  v_retention_days := case when v_privacy.enabled then least(30, v_privacy.retention_days) else 30 end;

  update app_private.live_survey_sessions set closed_at = expires_at
  where survey_id = p_survey_id and closed_at is null and expires_at <= v_now;

  insert into app_private.live_survey_sessions (
    survey_id, title, questions, privacy, expires_at, purge_at
  ) values (
    p_survey_id, v_survey.title, v_questions,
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
