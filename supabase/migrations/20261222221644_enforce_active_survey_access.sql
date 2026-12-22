-- Resolve permissions from the current domain account on every request.
-- The same Supabase Auth session can outlive a block or membership removal.
create or replace function app_private.current_account_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select a.id
  from public.account_auth_users au
  join public.accounts a on a.id = au.account_id
  where au.auth_user_id = (select auth.uid()) and a.status = 'active';
$$;

-- Login must still distinguish a blocked account from an uninitialized one.
-- The auth mapping is itself restricted to the caller by RLS.
revoke select on public.accounts from authenticated;
grant select (id, status) on public.accounts to authenticated;

alter policy "accounts read own account" on public.accounts
  using (id = (
    select au.account_id from public.account_auth_users au
    where au.auth_user_id = (select auth.uid())
  ));

create or replace function app_private.can_manage_survey(p_survey_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.surveys s
    where s.id = p_survey_id
      and (
        (
          s.owner_account_id = (select app_private.current_account_id())
          and (s.workspace_id is null or app_private.is_workspace_member(s.workspace_id))
        )
        or (
          s.workspace_id is not null
          and app_private.has_workspace_role(
            s.workspace_id, array['owner', 'admin']::public.workspace_member_role[]
          )
        )
      )
  );
$$;

-- Managing a survey always includes reading it. Other active members may
-- also read workspace-shared surveys and their results.
create or replace function app_private.can_read_survey(p_survey_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app_private.can_manage_survey(p_survey_id) or exists (
    select 1 from public.surveys s
    where s.id = p_survey_id
      and s.visibility = 'workspace'
      and app_private.is_workspace_member(s.workspace_id)
  );
$$;

-- Return false (never null) for callers without an active account. Both RLS
-- and privileged procedures that use IF NOT rely on this check.
create or replace function app_private.can_create_survey(
  p_owner_account_id uuid,
  p_workspace_id uuid,
  p_visibility public.survey_visibility
)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (
    p_owner_account_id = (select app_private.current_account_id())
    and (
      (p_workspace_id is null and p_visibility = 'private')
      or (p_workspace_id is not null and app_private.is_workspace_member(p_workspace_id))
    )
  ) is true;
$$;

-- USING checks the stored survey. WITH CHECK must check the proposed
-- destination directly, since looking up the ID again sees the old workspace.
alter policy "surveys manageable update" on public.surveys
  with check (
    app_private.can_create_survey(owner_account_id, workspace_id, visibility)
    or (
      workspace_id is not null
      and app_private.has_workspace_role(
        workspace_id, array['owner', 'admin']::public.workspace_member_role[]
      )
    )
  );

-- Keep the existing bootstrap and sync contracts for the deployed client.
create or replace function app_private.ensure_account_initialized_v2()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_uid uuid := auth.uid();
  v_account_id uuid;
begin
  if v_auth_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_auth_uid::text, 0));

  select aau.account_id
    into v_account_id
  from public.account_auth_users aau
  where aau.auth_user_id = v_auth_uid
  limit 1;

  -- An inactive account still needs its ID for the login status check.
  -- Do not recreate missing profile or settings rows during a block.
  if exists (
    select 1 from public.accounts a
    where a.id = v_account_id and a.status <> 'active'
  ) then
    return v_account_id;
  end if;

  if v_account_id is null then
    v_account_id := extensions.gen_random_uuid();

    insert into public.app_users(user_id)
    values (v_account_id)
    on conflict (user_id) do nothing;

    insert into public.account_auth_users(auth_user_id, account_id)
    values (v_auth_uid, v_account_id)
    on conflict (auth_user_id) do nothing;

    select aau.account_id
      into v_account_id
    from public.account_auth_users aau
    where aau.auth_user_id = v_auth_uid
    limit 1;

    if v_account_id is null then
      raise exception 'Failed to create account mapping for authenticated user';
    end if;
  end if;

  insert into public.app_users(user_id)
  values (v_account_id)
  on conflict (user_id) do nothing;

  insert into public.accounts(id)
  values (v_account_id)
  on conflict (id) do nothing;

  insert into public.profiles(id)
  values (v_account_id)
  on conflict (id) do nothing;

  insert into public.user_settings(user_id)
  values (v_account_id)
  on conflict (user_id) do nothing;

  return v_account_id;
end;
$$;

create or replace function app_private.sync_my_identity(
  p_provider text,
  p_subject text,
  p_email text default null,
  p_provider_display_name text default null,
  p_email_is_private boolean default false,
  p_raw_user_meta jsonb default null,
  p_raw_app_meta jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_uid uuid := auth.uid();
  v_account_id uuid;
  v_existing_account_id uuid;
  v_provider text := nullif(btrim(p_provider), '');
  v_subject text := nullif(btrim(p_subject), '');
  v_row_count integer;
begin
  if v_auth_uid is null then
    raise exception 'Not authenticated';
  end if;

  if v_provider is null then
    raise exception 'Provider cannot be empty';
  end if;

  if v_subject is null then
    raise exception 'Subject cannot be empty';
  end if;

  v_account_id := app_private.current_account_id();

  if v_account_id is null then
    v_account_id := app_private.ensure_account_initialized_v2();
    -- Bootstrap also returns existing, inactive mappings. Only sync an active one.
    if app_private.current_account_id() is distinct from v_account_id then
      return v_account_id;
    end if;
  end if;

  select ui.user_id
    into v_existing_account_id
  from public.user_identities ui
  where ui.provider = v_provider
    and ui.subject = v_subject
  limit 1;

  if v_existing_account_id is not null
     and v_existing_account_id <> v_account_id then
    raise exception
      'Identity %:% is already linked to another account',
      v_provider,
      v_subject
      using errcode = '23505';
  end if;

  insert into public.user_identities (
    user_id,
    auth_user_id,
    provider,
    subject,
    email,
    email_is_private,
    provider_display_name,
    linked_at,
    last_seen_at,
    raw_user_meta,
    raw_app_meta
  )
  values (
    v_account_id,
    v_auth_uid,
    v_provider,
    v_subject,
    p_email,
    coalesce(p_email_is_private, false),
    p_provider_display_name,
    now(),
    now(),
    p_raw_user_meta,
    p_raw_app_meta
  )
  on conflict (provider, subject) do update
    set
      auth_user_id = excluded.auth_user_id,
      email = coalesce(excluded.email, public.user_identities.email),
      email_is_private = excluded.email_is_private,
      provider_display_name = coalesce(
        excluded.provider_display_name,
        public.user_identities.provider_display_name
      ),
      last_seen_at = now(),
      raw_user_meta = coalesce(
        excluded.raw_user_meta,
        public.user_identities.raw_user_meta
      ),
      raw_app_meta = coalesce(
        excluded.raw_app_meta,
        public.user_identities.raw_app_meta
      )
    where public.user_identities.user_id = excluded.user_id;

  get diagnostics v_row_count = row_count;

  if v_row_count = 0 then
    raise exception
      'Identity %:% could not be synced because it belongs to another account',
      v_provider,
      v_subject
      using errcode = '23505';
  end if;

  update public.profiles
     set
       contact_email = case
         when contact_email is null and p_email is not null then p_email
         else contact_email
       end,
       first_seen_auth_provider = coalesce(first_seen_auth_provider, v_provider),
       support_label = case
         when support_label is not null then support_label
         when p_provider_display_name is not null then p_provider_display_name
         when p_email is not null then p_email
         else 'user-' || left(v_account_id::text, 8)
       end,
       updated_at = now()
   where id = v_account_id;

  return v_account_id;
end;
$$;

-- This is the existing service-only endpoint. Nothing calls it during
-- migration. Only active accounts may request deletion through the app.
create or replace function app_private.delete_account_data_for_auth_user(
  p_auth_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_survey_id uuid;
  v_workspace_id uuid;
begin
  if p_auth_user_id is null then
    raise exception 'Auth user id is required.';
  end if;

  select aau.account_id
    into v_account_id
  from public.account_auth_users aau
  where aau.auth_user_id = p_auth_user_id
  limit 1;

  if v_account_id is null then
    return null;
  end if;

  -- The delete-account Edge Function uses a service credential, not the user's
  -- JWT. Check the mapped account before deleting any surveys or workspaces.
  perform 1 from public.accounts
  where id = v_account_id and status = 'active'
  for update;
  if not found then
    raise exception 'An active account is required.' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.workspace_members owner_membership
    where owner_membership.account_id = v_account_id
      and owner_membership.role = 'owner'
      and owner_membership.status = 'active'
      and exists (
        select 1
        from public.workspace_members other_member
        where other_member.workspace_id = owner_membership.workspace_id
          and other_member.account_id <> v_account_id
          and other_member.status = 'active'
      )
      and not exists (
        select 1
        from public.workspace_members other_owner
        where other_owner.workspace_id = owner_membership.workspace_id
          and other_owner.account_id <> v_account_id
          and other_owner.role = 'owner'
          and other_owner.status = 'active'
      )
  ) then
    raise exception 'Transfer workspace ownership before deleting this account.';
  end if;

  for v_workspace_id in
    select wm.workspace_id
    from public.workspace_members wm
    where wm.account_id = v_account_id
      and wm.status = 'active'
      and not exists (
        select 1
        from public.workspace_members other_member
        where other_member.workspace_id = wm.workspace_id
          and other_member.account_id <> v_account_id
          and other_member.status = 'active'
      )
  loop
    perform app_private.delete_workspace_tree(v_workspace_id);
  end loop;

  for v_survey_id in
    select s.id
    from public.surveys s
    where s.owner_account_id = v_account_id
      and s.workspace_id is null
  loop
    perform app_private.delete_survey_tree(v_survey_id);
  end loop;

  update public.workspace_members
  set
    status = 'removed',
    removed_at = now()
  where account_id = v_account_id
    and status = 'active';

  delete from public.app_users
  where user_id = v_account_id;

  return v_account_id;
end;
$$;

revoke execute on function public.delete_account_data_for_auth_user(uuid),
  app_private.delete_account_data_for_auth_user(uuid) from public, anon, authenticated;
