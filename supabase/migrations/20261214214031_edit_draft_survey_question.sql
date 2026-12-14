-- Keep visualization updates available on answered surveys. Structural edits
-- go through the draft check below, including changes made via the Data API.
revoke update on public.questions, public.question_options from authenticated;
grant update (visualization_type, visualization_color_mode) on public.questions to authenticated;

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
  p_options jsonb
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
  p_options jsonb
)
returns void
language sql security invoker
set search_path = ''
as $$
  select app_private.update_survey_question(
    p_survey_id, p_question_id, p_expected_updated_at, p_type, p_prompt,
    p_description, p_is_required, p_allow_multiple, p_scale_min, p_scale_max,
    p_scale_variant, p_options
  );
$$;

revoke all on function app_private.update_survey_question, public.update_survey_question
  from public, anon, authenticated, service_role;
grant execute on function app_private.update_survey_question, public.update_survey_question
  to authenticated;
