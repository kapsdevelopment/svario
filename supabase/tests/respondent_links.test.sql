begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'link-owner@example.test'),
  ('10000000-0000-4000-8000-000000000002', 'link-reader@example.test');
insert into public.app_users (user_id) values
  ('20000000-0000-4000-8000-000000000001'), ('20000000-0000-4000-8000-000000000002');
insert into public.accounts (id) values
  ('20000000-0000-4000-8000-000000000001'), ('20000000-0000-4000-8000-000000000002');
insert into public.account_auth_users (auth_user_id, account_id) values
  ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002');
insert into public.workspaces (id, name, type, slug) values
  ('30000000-0000-4000-8000-000000000001', 'Test', 'team', 'link-test');
insert into public.workspace_members (workspace_id, account_id, role) values
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','owner'),
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','member');
insert into app_private.workspace_respondent_branding (workspace_id, display_name, accent_color, logo_png, is_active)
values ('30000000-0000-4000-8000-000000000001','Test','#345678',decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRWsAAAAASUVORK5CYII=', 'base64'),true);
insert into public.surveys (id, owner_account_id, workspace_id, title, status, visibility, slug)
values ('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000001','Legacy','published','workspace','fagdag-aabbccdd');
insert into public.surveys (title,slug,status,starts_at,ends_at,live_only) values
  ('Another','link-other','published',null,null,false),
  ('Draft','link-draft','draft',null,null,false),
  ('Later','link-later','published',now()+interval '1 day',null,false),
  ('Over','link-expired','published',null,now()-interval '1 day',false),
  ('Live','link-live','published',null,null,true);
insert into public.surveys (id, owner_account_id, title, status, slug)
values ('40000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',
        'Closed','closed','link-closed');
insert into public.survey_sections (survey_id, title) values ('40000000-0000-4000-8000-000000000001','Part one');
insert into public.questions (id, survey_id, prompt, type) values
  ('50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','Ready?', 'multiple_choice');
insert into public.question_options (id,question_id,label,sort_order) values
  ('60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','Yes',0),
  ('60000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000001','No',1);
update public.survey_privacy_settings set enabled=true, controller_name='Test',legal_basis='consent',
  consent_text='I agree',legal_basis_note='private-note' where survey_id='40000000-0000-4000-8000-000000000001';

set local role anon;
set local request.headers = '{"cf-connecting-ip":"192.0.2.1"}';
select throws_ok($$select slug from public.surveys$$,'42501',null,'No list of published links');
select throws_ok($$select title from public.survey_sections$$,'42501',null,'No direct sections');
select throws_ok($$select prompt from public.questions$$,'42501',null,'No direct questions');
select throws_ok($$select label from public.question_options$$,'42501',null,'No direct choices');
select throws_ok($$select controller_contact from public.survey_privacy_settings$$,'42501',null,'No direct privacy settings');
select throws_ok($$select * from public.survey_responses$$,'42501',null,'No direct responses');
select throws_ok($$select * from app_private.respondent_link_failures$$,'42501',null,'The limiter is private');
select throws_ok($$select app_private.save_survey_response('link-other','[]')$$,'42501',null,'Cannot bypass the submission gate');
select throws_ok($$select public.renew_survey_link('40000000-0000-4000-8000-000000000001','fagdag-aabbccdd')$$,
  '42501',null,'No anonymous rotation');

select is(public.get_published_survey(' FAGDAG-AABBCCDD ')->>'title','Legacy','Existing links still resolve');
select is(public.get_published_survey('fagdag-aabbccdd')#>>'{sections,0,title}','Part one','Sections load');
select is(public.get_published_survey('fagdag-aabbccdd')#>>'{questions,0,options,1,label}','No','Choices are ordered');
select is(public.get_published_survey('fagdag-aabbccdd')#>>'{privacy,consentText}','I agree','Privacy information loads');
select ok(public.get_published_survey('fagdag-aabbccdd')::text !~ '(private-note|owner_account_id|workspace_id|link-other|responses)',
  'The response excludes private fields and other surveys');
select is(public.get_published_survey('link-other')->'privacy','null'::jsonb,'Disabled privacy settings stay private');
select is_empty($$select val from (values ('link-closed'),('link-live'),('link-later'),('link-expired'),
  ('link-draft'),('fagdag'),('fagdag-%'),(''),(null),('40000000-0000-4000-8000-000000000001')) t(val)
  where public.get_published_survey(val) is not null$$,'Closed, live, scheduled, invalid and partial links return no data');
select is((select display_name from public.get_survey_respondent_branding('fagdag-aabbccdd')), 'Test', 'Branding loads with the same link');
set local test.answers = '[{"questionId":"50000000-0000-4000-8000-000000000001","optionIds":["60000000-0000-4000-8000-000000000001"]}]';
select throws_ok($$select public.submit_survey_response('fagdag-aabbccdd',current_setting('test.answers')::jsonb)$$,
  'P0001','Samtykke må bekreftes før svaret kan sendes inn.','Consent is still required');
select isnt(public.submit_survey_response('fagdag-aabbccdd',current_setting('test.answers')::jsonb,
  p_privacy_consent_given=>true),null::uuid,'Old QR URL accepts an answer');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*) from public.surveys where slug='fagdag-aabbccdd'),1::bigint,'Shared read still works');
select throws_ok($$select public.renew_survey_link('40000000-0000-4000-8000-000000000001','fagdag-aabbccdd')$$,
  '42501',null,'Readers cannot rotate');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$update public.surveys set slug='chosen-value' where slug='fagdag-aabbccdd'$$,
  '42501',null,'Even owners cannot choose a replacement token');
reset role;
update public.survey_privacy_settings set enabled=false where survey_id='40000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('test.room',public.start_live_survey('40000000-0000-4000-8000-000000000001')::text,true);
reset role;
update public.survey_privacy_settings set enabled=true where survey_id='40000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('test.new_slug', public.renew_survey_link('40000000-0000-4000-8000-000000000001','fagdag-aabbccdd'),true);
select matches(current_setting('test.new_slug'),'^[0-9a-f]{32}$','A rotated link has a 128-bit token');
select throws_ok($$select public.renew_survey_link('40000000-0000-4000-8000-000000000001','fagdag-aabbccdd')$$,
  'P0001',null,'A stale confirmation cannot rotate again');
select is((select count(*) from public.answers),1::bigint,'Existing answers survive rotation');
select matches((public.create_survey_draft(p_title=>'Private name',p_slug=>'fagdag-aabbccdd')).slug,
  '^[0-9a-f]{32}$','Old clients cannot reclaim a revoked link');
select matches((public.create_survey_draft(p_title=>'Private name')).slug,'^[0-9a-f]{32}$','New clients need no slug');
select set_config('test.copy',public.repeat_survey_once('40000000-0000-4000-8000-000000000001')::text,true);
select matches((select slug from public.surveys where id=current_setting('test.copy')::uuid),
  '^[0-9a-f]{32}$','Copied surveys receive new random links');
select set_config('test.closed_slug', public.renew_survey_link('40000000-0000-4000-8000-000000000002','link-closed'),true);
select matches(current_setting('test.closed_slug'),'^[0-9a-f]{32}$','Owners can replace a closed survey link before reopening');
set local role anon;
select is(public.get_published_survey(current_setting('test.closed_slug')),null::jsonb,'Renewal does not reopen a closed survey');
select is(public.get_published_survey('fagdag-aabbccdd'),null::jsonb,'The old link no longer returns the form');
select is_empty($$select * from public.get_survey_respondent_branding('fagdag-aabbccdd')$$,'The old link no longer returns branding');
select is(public.submit_survey_response('fagdag-aabbccdd',current_setting('test.answers')::jsonb,
  p_privacy_consent_given=>true),null::uuid,'An already open form cannot submit after rotation');
select is(current_setting('response.status'),'410','Revoked submissions return Gone');
select is(public.get_published_survey(current_setting('test.new_slug'))->>'title','Legacy','New link opens the same survey');
select is((select display_name from public.get_survey_respondent_branding(current_setting('test.new_slug'))),'Test','New link loads branding');
select isnt(public.submit_survey_response(current_setting('test.new_slug'),current_setting('test.answers')::jsonb,
  p_privacy_consent_given=>true),null::uuid,'The new URL accepts answers');
select is(public.get_live_survey_status(current_setting('test.room')::uuid,gen_random_uuid())->>'status','lobby',
  'Existing live QR sessions are independent of the respondent link');

set local request.headers = '{"cf-connecting-ip":"192.0.2.2"}';
do $$ begin
  for i in 1..58 loop perform public.get_published_survey('missing-' || i); end loop;
  perform public.get_survey_respondent_branding('missing-brand');
  perform public.submit_survey_response('missing-survey','[]');
end $$;
select throws_ok($$select public.get_published_survey('link-other')$$,'PT429',null,'Repeated misses are rate limited');
select throws_ok($$select public.submit_survey_response('missing','[]')$$,'PT429',null,'Submissions use the same budget');
select throws_ok($$select * from public.get_survey_respondent_branding('missing')$$,'PT429',null,'Branding uses the same budget');
set local request.headers = '{"cf-connecting-ip":"192.0.2.3"}';
select is(public.get_published_survey('link-other')->>'title','Another','Other clients are unaffected');
reset role;
update app_private.respondent_link_failures set started_at = now()-interval '2 minutes'
  where fingerprint = extensions.digest('192.0.2.2','sha256');
set local role anon;
set local request.headers = '{"cf-connecting-ip":"192.0.2.2"}';
select is(public.get_published_survey('link-other')->>'title','Another','A new window allows access again');

reset role;
select * from finish();
rollback;
