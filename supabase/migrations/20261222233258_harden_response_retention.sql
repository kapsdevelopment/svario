-- Install safeguards only. No existing responses are changed by this migration.
-- Only the existing settings RPC may edit a rule from an application session.
revoke insert, update, delete on public.survey_privacy_settings from anon, authenticated;

-- Normal submissions already set a deadline. Cover other insertion paths and
-- fail closed if a required policy is incomplete. The publication check runs
-- first and locks the parent survey for the duration of the submission.
create function app_private.set_missing_response_deadline()
returns trigger language plpgsql security invoker
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_settings public.survey_privacy_settings%rowtype;
begin
  select * into strict v_settings from public.survey_privacy_settings where survey_id = new.survey_id;
  if v_settings.enabled then
    if v_settings.retention_days is null then
      raise exception 'Velg en lagringstid for skjemaet.';
    end if;
    new.retention_due_at := new.submitted_at + make_interval(days => v_settings.retention_days);
  end if;
  return new;
end;
$$;
revoke all on function app_private.set_missing_response_deadline() from public, anon, authenticated, service_role;

create trigger survey_responses_set_missing_deadline
before insert on public.survey_responses
for each row when (new.retention_due_at is null and new.anonymized_at is null)
execute function app_private.set_missing_response_deadline();

create or replace function app_private.update_survey_privacy_settings(
  p_survey_id uuid,
  p_enabled boolean,
  p_personal_data_expected boolean,
  p_controller_name text default null,
  p_controller_contact text default null,
  p_purpose text default null,
  p_legal_basis public.survey_legal_basis default null,
  p_legal_basis_note text default null,
  p_consent_text text default null,
  p_retention_days integer default null,
  p_retention_action public.survey_retention_action default 'delete_response',
  p_respondent_notice text default null,
  p_retention_change_reason text default null
)
returns public.survey_privacy_settings
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_previous_settings public.survey_privacy_settings%rowtype;
  v_settings public.survey_privacy_settings%rowtype;
  v_retention_change_reason text := nullif(
    btrim(coalesce(p_retention_change_reason, '')),
    ''
  );
  v_retention_extended boolean := false;
  v_existing_response_count integer := 0;
  v_affected_response_count integer := 0;
begin
  if p_survey_id is null then
    raise exception 'Survey id is required.';
  end if;

  if not app_private.can_manage_survey(p_survey_id) then
    raise exception 'Survey not found or not manageable by current account.';
  end if;

  -- Ordinary submissions hold FOR SHARE on this row while reading the policy.
  -- Serialize the count, extension check and recalculation with submissions.
  perform 1 from public.surveys where id = p_survey_id for no key update;
  if not found or not app_private.can_manage_survey(p_survey_id) then
    raise exception 'Survey not found or not manageable by current account.';
  end if;

  if coalesce(p_enabled, false) and p_retention_days is null then
    raise exception 'Velg en lagringstid for skjemaet.';
  end if;

  select ps.*
    into v_previous_settings
  from public.survey_privacy_settings ps
  where ps.survey_id = p_survey_id;

  select count(*)
    into v_existing_response_count
  from public.survey_responses sr
  where sr.survey_id = p_survey_id
    and sr.anonymized_at is null;

  if v_previous_settings.enabled and not coalesce(p_enabled, false)
     and v_existing_response_count > 0 then
    raise exception 'Lagringstid kan ikke slås av når skjemaet har mottatt svar.';
  end if;

  v_retention_extended :=
    coalesce(p_enabled, false)
    and v_existing_response_count > 0
    and v_previous_settings.retention_days is not null
    and p_retention_days is not null
    and p_retention_days > v_previous_settings.retention_days;

  if v_retention_extended and v_retention_change_reason is null then
    raise exception 'Begrunnelse er påkrevd når lagringstiden forlenges.';
  end if;

  insert into public.survey_privacy_settings (
    survey_id,
    enabled,
    personal_data_expected,
    controller_name,
    controller_contact,
    purpose,
    legal_basis,
    legal_basis_note,
    consent_text,
    retention_days,
    retention_action,
    respondent_notice
  )
  values (
    p_survey_id,
    coalesce(p_enabled, false),
    coalesce(p_personal_data_expected, false),
    nullif(btrim(coalesce(p_controller_name, '')), ''),
    nullif(btrim(coalesce(p_controller_contact, '')), ''),
    nullif(btrim(coalesce(p_purpose, '')), ''),
    p_legal_basis,
    nullif(btrim(coalesce(p_legal_basis_note, '')), ''),
    case
      when p_legal_basis = 'consent'
        then nullif(btrim(coalesce(p_consent_text, '')), '')
      else null
    end,
    p_retention_days,
    coalesce(p_retention_action, 'delete_response'::public.survey_retention_action),
    nullif(btrim(coalesce(p_respondent_notice, '')), '')
  )
  on conflict (survey_id) do update
  set
    enabled = excluded.enabled,
    personal_data_expected = excluded.personal_data_expected,
    controller_name = excluded.controller_name,
    controller_contact = excluded.controller_contact,
    purpose = excluded.purpose,
    legal_basis = excluded.legal_basis,
    legal_basis_note = excluded.legal_basis_note,
    consent_text = excluded.consent_text,
    retention_days = excluded.retention_days,
    retention_action = excluded.retention_action,
    respondent_notice = excluded.respondent_notice
  returning * into v_settings;

  -- A legacy response without a deadline under an already active rule must
  -- be reviewed separately. Even a new contact address used to schedule it.
  if v_settings.enabled and (
      not coalesce(v_previous_settings.enabled, false)
      or v_settings.retention_days is distinct from v_previous_settings.retention_days
  ) then
    update public.survey_responses sr
       set retention_due_at = sr.submitted_at + make_interval(days => v_settings.retention_days)
     where sr.survey_id = p_survey_id
       and sr.anonymized_at is null
       and (sr.retention_due_at is not null or v_previous_settings.enabled is false);
    get diagnostics v_affected_response_count = row_count;
  end if;

  if v_retention_extended then
    insert into public.survey_privacy_events (
      survey_id,
      event_type,
      details
    )
    values (
      p_survey_id,
      'retention_extended',
      jsonb_build_object(
        'previousRetentionDays', v_previous_settings.retention_days,
        'newRetentionDays', v_settings.retention_days,
        'reason', v_retention_change_reason,
        'affectedResponseCount', v_affected_response_count,
        'changedByAccountId', app_private.current_account_id()
      )
    );
  end if;

  return v_settings;
end;
$$;

-- Explicit, operator-only repair. An approved list of IDs, rule and reason is
-- required. No scheduled job or application code invokes this function.
alter type public.survey_privacy_event_type add value if not exists 'retention_deadline_restored';

create function app_private.restore_response_deadlines(
  p_survey_id uuid,
  p_response_ids uuid[],
  p_expected_days integer,
  p_expected_action public.survey_retention_action,
  p_reason text
)
returns integer language plpgsql security invoker
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_settings public.survey_privacy_settings%rowtype;
  v_count integer;
begin
  if nullif(btrim(p_reason), '') is null or coalesce(cardinality(p_response_ids), 0) = 0
     or cardinality(p_response_ids) <> (select count(distinct id) from unnest(p_response_ids) as x(id)) then
    raise exception 'Expected distinct response IDs and a reason for repair.';
  end if;

  perform 1 from public.surveys where id = p_survey_id for no key update;
  select * into strict v_settings from public.survey_privacy_settings where survey_id = p_survey_id for share;
  if not v_settings.enabled or v_settings.retention_days is null
     or v_settings.retention_days is distinct from p_expected_days
     or v_settings.retention_action is distinct from p_expected_action then
    raise exception 'Retention policy differs from the approved rule.';
  end if;

  with repaired as (
    update public.survey_responses r
       set retention_due_at = r.submitted_at + make_interval(days => v_settings.retention_days)
     where r.survey_id = p_survey_id and r.id = any(p_response_ids)
       and r.anonymized_at is null and r.retention_due_at is null
       and app_private.get_retention_action_for_response(r.privacy_notice_snapshot, v_settings.retention_action)
           = p_expected_action
    returning r.id, r.retention_due_at
  )
  insert into public.survey_privacy_events(survey_id, response_id, event_type, details)
  select p_survey_id, id, 'retention_deadline_restored', jsonb_build_object(
    'retentionDueAt', retention_due_at, 'retentionDays', p_expected_days,
    'action', p_expected_action, 'reason', btrim(p_reason), 'operator', current_user
  ) from repaired;
  get diagnostics v_count = row_count;
  if v_count <> cardinality(p_response_ids) then
    -- Abort the whole change, including the events, on any stale selection.
    raise exception 'Response selection no longer matches the approved repair.';
  end if;
  return v_count;
end;
$$;
revoke all on function app_private.restore_response_deadlines(
  uuid, uuid[], integer, public.survey_retention_action, text
) from public, anon, authenticated, service_role;

-- Run separately so a monitoring failure can never roll back the deletion job.
-- Only counts appear in cron.job_run_details. No respondent data or survey IDs.
create function app_private.check_response_retention()
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  v_missing bigint;
  v_overdue bigint;
begin
  select count(*) into v_missing
  from public.survey_responses r
  left join public.survey_privacy_settings p on p.survey_id = r.survey_id
  where r.anonymized_at is null and r.retention_due_at is null
    and (p.enabled or p.survey_id is null);

  select count(*) into v_overdue
  from public.survey_responses
  where retention_due_at <= now() - interval '30 minutes';

  if v_missing > 0 or v_overdue > 0 then
    raise exception 'Response retention needs review: missing=%, overdue=%', v_missing, v_overdue;
  end if;
end;
$$;
revoke all on function app_private.check_response_retention() from public, anon, authenticated, service_role;

select cron.schedule(
  'svario-check-response-retention',
  '45 3 * * *',
  $$select app_private.check_response_retention();$$
);
