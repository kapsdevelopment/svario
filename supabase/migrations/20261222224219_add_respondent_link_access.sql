-- Phase 1: deploy before the new web client. Existing slugs and QR URLs
-- remain unchanged. Phase 2 removes direct anon reads after the switch.
-- Keep the p_title and p_slug parameters for older clients and repeated drafts.
create or replace function app_private.create_survey_slug(p_title text)
returns text language sql volatile security definer set search_path = ''
as $$
  select encode(extensions.gen_random_bytes(16), 'hex');
$$;

-- Callers cannot plant or reclaim a chosen slug by directly inserting a row.
-- The draft and repeat RPCs both generate the link on the server.
revoke insert on public.surveys from authenticated;
revoke update (slug) on public.surveys from authenticated;
revoke all on function app_private.create_survey_slug(text) from public, anon, authenticated;

create or replace function app_private.create_survey_draft(
  p_workspace_id uuid default null,
  p_visibility public.survey_visibility default 'private',
  p_title text default null,
  p_description text default null,
  p_slug text default null,
  p_response_mode public.survey_response_mode default 'anonymous',
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null
)
returns public.surveys
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid := app_private.current_account_id();
  v_survey public.surveys%rowtype;
begin
  if v_account_id is null then
    raise exception 'Not authenticated.';
  end if;

  if p_title is null or length(btrim(p_title)) = 0 then
    raise exception 'Skjemaet må ha en tittel.';
  end if;

  if p_ends_at is not null
     and p_starts_at is not null
     and p_ends_at <= p_starts_at then
    raise exception 'Slutttidspunkt må være etter starttidspunkt.';
  end if;

  if not app_private.can_create_survey(
    v_account_id,
    p_workspace_id,
    p_visibility
  ) then
    raise exception 'Du har ikke tilgang til å opprette skjema her.';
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
    ends_at
  )
  values (
    v_account_id,
    p_workspace_id,
    p_visibility,
    btrim(p_title),
    nullif(btrim(coalesce(p_description, '')), ''),
    app_private.create_survey_slug(p_title),
    'draft',
    p_response_mode,
    p_starts_at,
    p_ends_at
  )
  returning * into v_survey;

  return v_survey;
end;
$$;

-- The link may be rotated after responses. Keep the survey identity, response
-- mode, workspace and publication history locked as before.
create or replace function app_private.prevent_survey_identity_changes_after_responses()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.survey_has_responses(old.id) and (
    old.id is distinct from new.id
    or old.workspace_id is distinct from new.workspace_id
    or old.response_mode is distinct from new.response_mode
    or old.published_at is distinct from new.published_at
  ) then
    raise exception 'Survey identity is locked because the survey has submitted responses.';
  end if;

  return new;
end;
$$;

create function app_private.renew_survey_link(p_survey_id uuid, p_expected_slug text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_slug text;
begin
  if not app_private.can_manage_survey(p_survey_id) then
    raise exception 'Du har ikke tilgang til å fornye lenken.' using errcode = '42501';
  end if;

  -- Compare the link shown in the confirmation dialog. A second editor or a
  -- retry must not invalidate a link someone just distributed.
  update public.surveys
     set slug = app_private.create_survey_slug(null)
   where id = p_survey_id and slug = p_expected_slug and not live_only
   returning slug into v_slug;
  if not found then
    raise exception 'Lenken er endret eller utilgjengelig. Oppdater siden og prøv igjen.';
  end if;
  return v_slug;
end;
$$;

create function public.renew_survey_link(p_survey_id uuid, p_expected_slug text)
returns text language sql security invoker set search_path = ''
as $$ select app_private.renew_survey_link(p_survey_id, p_expected_slug); $$;

revoke all on function app_private.renew_survey_link(uuid, text), public.renew_survey_link(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function app_private.renew_survey_link(uuid, text), public.renew_survey_link(uuid, text)
  to authenticated;

-- One failed-lookup budget per network address, shared by all links and
-- endpoints. Never persist a URL, raw address, answer or account identifier.
create table app_private.respondent_link_failures (
  fingerprint bytea primary key,
  started_at timestamptz not null,
  failures integer not null
);
alter table app_private.respondent_link_failures enable row level security;
revoke all on app_private.respondent_link_failures from public, anon, authenticated, service_role;
create index respondent_link_failures_age on app_private.respondent_link_failures (started_at);
select cron.schedule('purge-respondent-link-failures', '*/10 * * * *',
  $$delete from app_private.respondent_link_failures where started_at < now() - interval '10 minutes'$$);

-- Internal only. The trusted reverse proxy must supply the client address.
-- A miss returns NULL instead of throwing, so its counter is committed.
create function app_private.resolve_respondent_link(p_slug text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_addr text := coalesce(
    nullif(btrim(v_headers->>'cf-connecting-ip'), ''),
    nullif(btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), ''),
    nullif(btrim(v_headers->>'x-real-ip'), ''), 'unknown'
  );
  v_key bytea := extensions.digest(v_addr, 'sha256');
  v_id uuid;
  v_now timestamptz := statement_timestamp();
begin
  if exists (
    select 1 from app_private.respondent_link_failures
    where fingerprint = v_key and started_at > v_now - interval '1 minute' and failures >= 60
  ) then
    raise sqlstate 'PT429' using message = 'For mange lenkeforsøk. Prøv igjen om ett minutt.';
  end if;

  -- Match exactly, including legacy slugs. Serialize against link rotation
  -- and closure for the duration of a submission.
  select s.id into v_id
  from public.surveys s
  where s.slug = lower(btrim(p_slug))
  for share of s;

  -- Check in a separate statement after taking the lock. If another transaction
  -- just closed the survey, its change must be visible to this lookup.
  if v_id is not null and not app_private.is_survey_publicly_answerable(v_id) then
    v_id := null;
  end if;

  if v_id is null then
    insert into app_private.respondent_link_failures as f (fingerprint, started_at, failures)
    values (v_key, v_now, 1)
    on conflict (fingerprint) do update set
      started_at = case when f.started_at <= v_now - interval '1 minute' then v_now else f.started_at end,
      failures = case when f.started_at <= v_now - interval '1 minute' then 1 else f.failures + 1 end;
  end if;
  return v_id;
end;
$$;
revoke all on function app_private.resolve_respondent_link(text) from public, anon, authenticated, service_role;

-- Explicit field lists prevent new internal columns from becoming public.
create function app_private.get_published_survey(p_slug text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := app_private.resolve_respondent_link(p_slug);
begin
  if v_id is null then return null; end if;
  return (
    select jsonb_build_object(
      'id', s.id, 'title', s.title, 'description', s.description, 'slug', s.slug,
      'status', s.status, 'response_mode', s.response_mode, 'starts_at', s.starts_at,
      'ends_at', s.ends_at, 'published_at', s.published_at,
      'sections', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', ss.id, 'survey_id', ss.survey_id, 'title', ss.title,
          'description', ss.description, 'sort_order', ss.sort_order
        ) order by ss.sort_order)
        from public.survey_sections ss where ss.survey_id = s.id
      ), '[]'::jsonb),
      'questions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', q.id, 'survey_id', q.survey_id, 'section_id', q.section_id,
          'type', q.type, 'prompt', q.prompt, 'description', q.description,
          'is_required', q.is_required, 'allow_multiple', q.allow_multiple,
          'scale_min', q.scale_min, 'scale_max', q.scale_max, 'scale_variant', q.scale_variant,
          'scale_opt_out', q.scale_opt_out, 'sort_order', q.sort_order,
          'word_cloud_mode', q.word_cloud_mode, 'visualization_type', q.visualization_type,
          'visualization_color_mode', q.visualization_color_mode,
          'options', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', o.id, 'question_id', o.question_id, 'label', o.label,
              'value', o.value, 'sort_order', o.sort_order
            ) order by o.sort_order)
            from public.question_options o where o.question_id = q.id
          ), '[]'::jsonb)
        ) order by q.sort_order)
        from public.questions q where q.survey_id = s.id
      ), '[]'::jsonb),
      'privacy', (
        select jsonb_build_object(
          'controllerName', ps.controller_name, 'controllerContact', ps.controller_contact,
          'purpose', ps.purpose, 'legalBasis', ps.legal_basis, 'consentText', ps.consent_text,
          'retentionDays', ps.retention_days, 'respondentNotice', ps.respondent_notice,
          'enabled', true
        ) from public.survey_privacy_settings ps where ps.survey_id = s.id and ps.enabled
      )
    ) from public.surveys s where s.id = v_id
  );
end;
$$;

create function public.get_published_survey(p_slug text)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.get_published_survey(p_slug); $$;

-- Branding uses the same check and budget, including when requested separately.
create or replace function app_private.get_survey_respondent_branding(p_slug text)
returns table (display_name text, accent_color text, logo_png_base64 text)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid := app_private.resolve_respondent_link(p_slug);
begin
  if v_id is null then return; end if;
  return query
    select btrim(b.display_name), b.accent_color, replace(encode(b.logo_png, 'base64'), chr(10), '')
    from public.surveys s
    join public.workspaces w on w.id = s.workspace_id and w.status = 'active'
    join app_private.workspace_respondent_branding b on b.workspace_id = w.id and b.is_active
    where s.id = v_id;
end;
$$;
alter function public.get_survey_respondent_branding(text) volatile;

revoke all on function app_private.get_published_survey(text), public.get_published_survey(text),
  app_private.get_survey_respondent_branding(text), public.get_survey_respondent_branding(text)
  from public, anon, authenticated, service_role;
grant execute on function app_private.get_published_survey(text), public.get_published_survey(text),
  app_private.get_survey_respondent_branding(text), public.get_survey_respondent_branding(text) to anon;

-- Keep the existing answer validation, consent, retention and submission
-- throttling implementation private behind the same link gate.
alter function app_private.submit_survey_response(text, jsonb, text, text, jsonb, boolean)
  rename to save_survey_response;
revoke all on function app_private.save_survey_response(text, jsonb, text, text, jsonb, boolean)
  from public, anon, authenticated, service_role;

create function app_private.submit_survey_response(
  p_survey_slug text, p_answers jsonb, p_respondent_name text default null,
  p_respondent_email text default null, p_metadata jsonb default '{}'::jsonb,
  p_privacy_consent_given boolean default false
)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  if app_private.resolve_respondent_link(p_survey_slug) is null then
    perform set_config('response.status', '410', true);
    return null;
  end if;
  return app_private.save_survey_response(
    p_survey_slug, p_answers, p_respondent_name, p_respondent_email, p_metadata, p_privacy_consent_given
  );
end;
$$;
revoke all on function app_private.submit_survey_response(text, jsonb, text, text, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function app_private.submit_survey_response(text, jsonb, text, text, jsonb, boolean)
  to anon, authenticated, service_role;
