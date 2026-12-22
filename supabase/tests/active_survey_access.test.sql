begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(73);

-- Auth identities and domain accounts deliberately have different IDs.
insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'owner@example.test'),
  ('10000000-0000-4000-8000-000000000002', 'author@example.test'),
  ('10000000-0000-4000-8000-000000000003', 'reader@example.test'),
  ('10000000-0000-4000-8000-000000000004', 'outsider@example.test'),
  ('10000000-0000-4000-8000-000000000005', 'new@example.test');

insert into public.app_users (user_id) values
  ('20000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002'),
  ('20000000-0000-4000-8000-000000000003'),
  ('20000000-0000-4000-8000-000000000004');

with mappings as (
  insert into public.account_auth_users (auth_user_id, account_id) values
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
    ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002'),
    ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003'),
    ('10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000004')
  returning account_id
)
insert into public.accounts (id) select account_id from mappings;

insert into public.workspaces (id, name, slug, type) values
  ('30000000-0000-4000-8000-000000000001', 'Test', 'access-test', 'team');
insert into public.workspace_members (workspace_id, account_id, role) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'member'),
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'member');

insert into public.surveys (id, owner_account_id, workspace_id, visibility, title, slug, status) values
  ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000001', 'workspace', 'Shared', 'access-shared', 'published'),
  ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000001', 'private', 'Private', 'access-private', 'draft'),
  ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002',
    null, 'private', 'Personal', 'access-personal', 'draft');
insert into public.questions (id, survey_id, type, prompt) values
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'multiple_choice', 'Ready?');
insert into public.question_options (id, question_id, label, sort_order) values
  ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'Yes', 0),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'No', 1);

set local role anon;
select results_eq($$select slug from public.surveys where slug like 'access-%'$$,
  $$values ('access-shared'::text)$$, 'A respondent sees only the open questionnaire');
select lives_ok($$select public.submit_survey_response('access-shared',
  '[{"questionId":"50000000-0000-4000-8000-000000000001","optionIds":["60000000-0000-4000-8000-000000000001"]}]')$$,
  'A respondent can submit an answer');
select throws_ok($$select * from public.answers$$, '42501', null, 'Respondents cannot read answers');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is_empty($$select * from public.surveys$$, 'An unmapped login cannot access surveys');
select lives_ok($$select public.sync_my_identity('email', 'new')$$,
  'First-time identity sync can still initialize a new account');
select is((select id from public.accounts), app_private.current_account_id(),
  'A new user sees only the account returned by the active account lookup');
select is((select count(*) from public.profiles), 1::bigint, 'New accounts receive a profile');
select is((select count(*) from public.user_settings), 1::bigint, 'New accounts receive settings');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is_empty($$select * from public.surveys where slug like 'access-%'$$, 'Outsiders have no survey access');
select is_empty($$select * from public.answers$$, 'Outsiders cannot read answers');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
select results_eq($$select slug from public.surveys$$, $$values ('access-shared'::text)$$,
  'Other members see shared surveys only');
select is((select count(*) from public.answers), 1::bigint, 'Members can read shared results');
select is_empty($$update public.surveys set title = title returning id$$, 'Sharing does not grant editing');

-- Elevation and blocking should take effect without a new access token.
reset role;
update public.workspace_members set role = 'admin' where account_id = '20000000-0000-4000-8000-000000000003';
set local role authenticated;
select isnt_empty($$update public.surveys set title = title where slug = 'access-private' returning id$$,
  'An active admin can edit private workspace drafts');
reset role;
update public.accounts set status = 'blocked' where id = '20000000-0000-4000-8000-000000000003';
set local role authenticated;
select is_empty($$select * from public.surveys$$, 'A blocked admin loses private and shared survey access');
select is_empty($$update public.surveys set title = title returning id$$, 'A blocked admin cannot edit');
select throws_ok($$select public.remove_workspace_member(
  '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')$$,
  'P0001', 'Not authenticated.', 'A blocked admin cannot remove members');
select is(public.ensure_account_initialized_v2(), '20000000-0000-4000-8000-000000000003'::uuid,
  'An inactive account retains its existing mapping even when the profile is absent');
reset role;
select is_empty($$select * from public.profiles where id = '20000000-0000-4000-8000-000000000003'$$,
  'Blocked bootstrap does not create a profile');
select is_empty($$select * from public.user_settings where user_id = '20000000-0000-4000-8000-000000000003'$$,
  'Blocked bootstrap does not create settings');
set local role authenticated;

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.ensure_account_initialized_v2(), '20000000-0000-4000-8000-000000000002'::uuid,
  'Login resolves the domain account');
select is(public.sync_my_identity('email', 'author'), '20000000-0000-4000-8000-000000000002'::uuid,
  'Active accounts can sync their login identity');
select is((select count(*) from public.surveys), 3::bigint, 'Active authors see all their surveys');
select is((select count(*) from public.answer_options), 1::bigint, 'Authors can read individual choices');
select isnt_empty($$update public.surveys set title = 'Edited' where slug = 'access-private' returning id$$,
  'Active authors can edit private workspace drafts');
select lives_ok($$select public.start_live_survey('40000000-0000-4000-8000-000000000001')$$,
  'An active author can host a live session');

-- Block the account while membership and the current JWT remain unchanged.
reset role;
update public.accounts set status = 'blocked' where id = '20000000-0000-4000-8000-000000000002';
set local role authenticated;
select is(public.ensure_account_initialized_v2(), '20000000-0000-4000-8000-000000000002'::uuid,
  'Bootstrap cannot replace a blocked domain account');
select lives_ok($$select public.sync_my_identity('email', 'blocked-sync')$$,
  'The existing login flow can reach its status check');
select results_eq($$select status::text from public.accounts$$, $$values ('blocked'::text)$$,
  'The client can still detect its own blocked status');
select throws_ok($$select blocked_reason from public.accounts$$,
  '42501', null, 'The internal block reason is not exposed to the client');
select throws_ok($$update public.accounts set status = 'active'$$,
  '42501', null, 'Accounts cannot unblock themselves');
select is_empty($$select * from public.workspaces$$, 'A blocked member loses workspace access');
select is_empty($$select * from public.workspace_members$$, 'A blocked member cannot list colleagues');
select is_empty($$select * from public.list_my_workspace_owners()$$, 'The owner directory RPC also denies access');
select is_empty($$select * from public.surveys$$, 'Blocking hides both workspace and personal surveys');
select is_empty($$select * from public.survey_responses$$, 'Blocking hides respondent records');
select is_empty($$select * from public.answers$$, 'Blocking hides individual answers');
select is_empty($$select * from public.answer_options$$, 'Blocking hides selected options');
select is_empty($$select * from public.profiles$$, 'Blocking hides profiles');
select is_empty($$select * from public.user_identities$$, 'Blocking hides identity details');
select is_empty($$update public.surveys set title = title returning id$$, 'Blocked authors cannot edit');
select is(app_private.can_create_survey('20000000-0000-4000-8000-000000000002', null, 'private'),
  false, 'The create guard explicitly denies an inactive account');
select throws_ok($$select public.create_survey_draft(p_title => 'Test', p_slug => 'access-blocked')$$,
  'P0001', 'Not authenticated.', 'Blocked authors cannot create personal surveys by RPC');
select throws_ok($$insert into public.surveys (owner_account_id, title, slug)
  values ('20000000-0000-4000-8000-000000000002', 'Test', 'access-insert')$$,
  '42501', null, 'Blocked authors cannot insert surveys directly');
select throws_ok($$select public.create_workspace('New', 'team')$$,
  'P0001', 'Not authenticated.', 'A blocked account cannot create workspaces');
select throws_ok($$select public.accept_workspace_invitation('test')$$,
  'P0001', 'Not authenticated.', 'Blocking prevents invitation acceptance before any token lookup');
select throws_ok($$select public.list_live_survey_sessions('40000000-0000-4000-8000-000000000001')$$,
  'P0001', null, 'Blocking also cuts off live results');
select throws_ok($$select public.delete_survey('40000000-0000-4000-8000-000000000003')$$,
  'P0001', 'Survey not found or not manageable by current account.', 'Blocked authors cannot delete personal surveys');
select throws_ok($$select public.delete_account_data_for_auth_user('10000000-0000-4000-8000-000000000002')$$,
  '42501', null, 'The account deletion endpoint is not directly callable by users');
set local role service_role;
select throws_ok($$select public.delete_account_data_for_auth_user('10000000-0000-4000-8000-000000000002')$$,
  '42501', 'An active account is required.', 'The Edge Function cannot delete data for a blocked account');
reset role;
select is_empty($$select * from public.user_identities where subject = 'blocked-sync'$$,
  'Login skips identity changes for a blocked account');

update public.accounts set status = 'pending_delete' where id = '20000000-0000-4000-8000-000000000002';
set local role authenticated;
select is_empty($$select * from public.surveys$$, 'Accounts pending deletion have no survey access');
reset role;
update public.accounts set status = 'deleted' where id = '20000000-0000-4000-8000-000000000002';
set local role authenticated;
select is_empty($$select * from public.surveys$$, 'Deleted accounts have no survey access');
reset role;
update public.accounts set status = 'active' where id = '20000000-0000-4000-8000-000000000002';
set local role authenticated;
select is((select count(*) from public.surveys), 3::bigint, 'Unblocking restores access for the same session');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select public.remove_workspace_member(
  '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')$$,
  'The workspace owner can remove the author');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq($$select slug from public.surveys$$, $$values ('access-personal'::text)$$,
  'A removed author keeps only the personal survey');
select is_empty($$select * from public.questions$$, 'A removed author cannot read workspace questions as staff');
select is_empty($$select * from public.survey_responses$$, 'A removed author cannot read responses');
select is_empty($$select * from public.answers$$, 'A removed author cannot export answers');
select is_empty($$select * from public.answer_options$$, 'A removed author cannot read individual choices');
select is_empty($$update public.surveys set title = title where workspace_id is not null returning id$$,
  'A removed author cannot edit either workspace survey');
select is_empty($$delete from public.surveys where slug = 'access-private' returning id$$,
  'A removed author cannot delete a workspace survey directly');
select throws_ok($$update public.surveys set workspace_id = '30000000-0000-4000-8000-000000000001'
  where slug = 'access-personal'$$, '42501', null, 'A former member cannot move personal drafts into the workspace');
select isnt_empty($$update public.surveys set title = 'Still mine' where slug = 'access-personal' returning id$$,
  'The former member can edit a personal draft');
select throws_ok($$select public.repeat_survey_once('40000000-0000-4000-8000-000000000001')$$,
  'P0001', 'Survey not found or not readable by current account.', 'A removed author cannot copy the survey');
select throws_ok($$select public.list_live_survey_sessions('40000000-0000-4000-8000-000000000001')$$,
  'P0001', null, 'A removed host cannot access existing live sessions');
select throws_ok($$select public.delete_survey('40000000-0000-4000-8000-000000000002')$$,
  'P0001', 'Survey not found or not manageable by current account.', 'A removed author cannot delete a workspace draft');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.surveys), 2::bigint, 'Workspace owner retains both surveys');
select is((select count(*) from public.answers), 1::bigint, 'Workspace owner retains submitted answers');
select isnt_empty($$update public.surveys set title = 'Retained' where slug = 'access-private' returning id$$,
  'Workspace owner can manage the removed author’s private draft');

set local role service_role;
select is(public.delete_account_data_for_auth_user('10000000-0000-4000-8000-000000000002'),
  '20000000-0000-4000-8000-000000000002'::uuid, 'Server deletion still works for an active former member');
set local role authenticated;
select is((select count(*) from public.surveys where owner_account_id is null), 2::bigint,
  'Workspace surveys survive deletion of the former member’s account');
select isnt_empty($$update public.surveys set title = 'Still editable' where slug = 'access-private' returning id$$,
  'The workspace can still administer a survey with a null author');

select * from finish();
rollback;
