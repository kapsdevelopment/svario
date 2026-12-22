-- Use a disposable local database. The worker operates on all due rows.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'UTC';
do $$ begin
  if exists (select 1 from public.survey_responses) then
    raise exception 'Run retention tests against an empty local database.';
  end if;
end $$;
select plan(40);

insert into auth.users (id,email) values
  ('10000000-0000-4000-8000-000000000001','owner@example.test'),
  ('10000000-0000-4000-8000-000000000002','outsider@example.test');
insert into public.app_users(user_id) values
  ('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
insert into public.accounts(id) select user_id from public.app_users on conflict do nothing;
insert into public.account_auth_users(auth_user_id,account_id) values
  ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002');

set local test.form = '40000000-0000-4000-8000-000000000001';
set local test.other = '40000000-0000-4000-8000-000000000002';
insert into public.surveys (id,owner_account_id,title,status,slug,response_mode) values
  (current_setting('test.form')::uuid,'20000000-0000-4000-8000-000000000001','Retention','published','retention-a','identified'),
  (current_setting('test.other')::uuid,'20000000-0000-4000-8000-000000000001','No rule','published','retention-b','anonymous');
insert into public.questions(id,survey_id,prompt,type) values
  ('50000000-0000-4000-8000-000000000001',current_setting('test.form')::uuid,'Test','multiple_choice');
insert into public.question_options(id,question_id,label,sort_order) values
  ('60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','Yes',0),
  ('60000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000001','No',1);

-- Reproduce the ten pre-policy responses, including dependent choices.
insert into public.survey_responses(survey_id,response_mode,submitted_at,respondent_name)
select current_setting('test.form')::uuid,'identified',now()-interval '100 days','Test'
from generate_series(1,10);
select is((select count(*) from public.survey_responses where retention_due_at=submitted_at+interval '90 days'),
  10::bigint,'A new insert without a deadline gets the active period from submission time');
update public.survey_responses set retention_due_at=null where survey_id=current_setting('test.form')::uuid;
select set_config('test.ids',array_agg(id)::text,true) from public.survey_responses;
with inserted as (
  insert into public.answers(response_id,question_id)
  select id,'50000000-0000-4000-8000-000000000001' from public.survey_responses returning id
)
insert into public.answer_options(answer_id,option_id)
select id,'60000000-0000-4000-8000-000000000001' from inserted;

insert into public.survey_responses(survey_id,response_mode,submitted_at,anonymized_at)
values (current_setting('test.other')::uuid,'anonymous',now()-interval '400 days',null),
       (current_setting('test.form')::uuid,'identified',now()-interval '400 days',now());
select throws_ok($$select app_private.check_response_retention()$$,'P0001',
  'Response retention needs review: missing=10, overdue=0','Monitor counts only missing required deadlines');
select results_eq($$select * from app_private.apply_due_response_retention(1000)$$,
  $$values (0,0)$$,'No historical cleanup without explicit repair');
select ok(exists(select 1 from cron.job where jobname='svario-check-response-retention' and active
  and schedule='45 3 * * *'),'The monitor is scheduled after the normal job');

set local role anon;
select throws_ok($$select app_private.apply_due_response_retention(1)$$,'42501',null,'Anonymous cannot run deletion');
select throws_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,p_retention_days=>1)$$,
  '42501',null,'Anonymous cannot change the period');
select set_config('test.recent',public.submit_survey_response('retention-a',
  '[{"questionId":"50000000-0000-4000-8000-000000000001","optionIds":["60000000-0000-4000-8000-000000000001"]}]',
  'Synthetic')::text,true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,p_retention_days=>1)$$,
  'P0001',null,'A non-owner cannot change retention');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select retention_due_at-submitted_at from public.survey_responses where id=current_setting('test.recent')::uuid),
  interval '90 days','Ordinary submission gets its original full deadline');
select throws_ok($$update public.survey_privacy_settings set retention_days=1 where survey_id=current_setting('test.form')::uuid$$,
  '42501',null,'An owner cannot bypass validation and auditing');
select throws_ok($$select app_private.restore_response_deadlines(current_setting('test.form')::uuid,
  current_setting('test.ids')::uuid[],90,'delete_response','Test')$$,'42501',null,'An owner cannot run operator repair');
select throws_ok($$select app_private.apply_due_response_retention(1000)$$,'42501',null,'An owner cannot run the worker');
select throws_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true)$$,
  'P0001','Velg en lagringstid for skjemaet.','Cannot silently clear an active period');
select throws_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,false,false)$$,
  'P0001','Lagringstid kan ikke slås av når skjemaet har mottatt svar.','Cannot cancel existing obligations');
select lives_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,
  p_controller_name=>'Test',p_retention_days=>90)$$,'A contact edit is allowed');
select is((select count(retention_due_at) from public.survey_responses),1::bigint,'Contact edits do not activate legacy dates');
select throws_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,p_retention_days=>180)$$,
  'P0001','Begrunnelse er påkrevd når lagringstiden forlenges.','Extending requires a reason');
select lives_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,
  p_retention_days=>180,p_retention_change_reason=>'Follow-up')$$,'Extension with reason succeeds');
select is((select retention_due_at-submitted_at from public.survey_responses where id=current_setting('test.recent')::uuid),
  interval '180 days','Extension is calculated from original submission');
select is((select details->>'affectedResponseCount' from public.survey_privacy_events
  where event_type='retention_extended' and details->>'reason'='Follow-up'),'1','Only a scheduled response was extended');
select lives_ok($$select public.update_survey_privacy_settings(current_setting('test.form')::uuid,true,true,p_retention_days=>90)$$,
  'Shortening restores the normal period');
select is((select count(retention_due_at) from public.survey_responses),1::bigint,'History and anonymized rows remain excluded');
reset role;

select throws_ok($$select app_private.restore_response_deadlines(current_setting('test.form')::uuid,
  current_setting('test.ids')::uuid[],30,'delete_response','Test')$$,
  'P0001','Retention policy differs from the approved rule.','A changed policy requires fresh review');
select throws_ok($$select app_private.restore_response_deadlines(current_setting('test.form')::uuid,
  current_setting('test.ids')::uuid[] || current_setting('test.recent')::uuid,90,'delete_response','Test')$$,
  'P0001','Response selection no longer matches the approved repair.','Stale selection aborts the whole repair');
select is((select count(retention_due_at) from public.survey_responses),1::bigint,'Failed repair does not even update valid rows');
select is(app_private.restore_response_deadlines(current_setting('test.form')::uuid,
  current_setting('test.ids')::uuid[],90,'delete_response','Approved fixtures'),10,'Exactly ten responses repaired');
select is((select count(*) from public.survey_responses where retention_due_at=submitted_at+interval '90 days'),
  11::bigint,'Original submission times determine all dates');
select is((select count(*) from public.survey_privacy_events where event_type='retention_deadline_restored'
  and details->>'reason'='Approved fixtures'),10::bigint,'Each approved repair was logged');
select throws_ok($$select app_private.restore_response_deadlines(current_setting('test.form')::uuid,
  current_setting('test.ids')::uuid[],90,'delete_response','Test')$$,
  'P0001','Response selection no longer matches the approved repair.','Re-running cannot reschedule or log twice');
select throws_ok($$select app_private.check_response_retention()$$,'P0001',
  'Response retention needs review: missing=0, overdue=10','Monitor reports overdue rows separately');
select results_eq($$select * from app_private.apply_due_response_retention(3)$$,$$values (3,0)$$,'Batch limit is respected');
select results_eq($$select * from app_private.apply_due_response_retention(1000)$$,$$values (7,0)$$,'Remaining seven older responses deleted');
select is((select count(*) from public.survey_privacy_events where event_type='response_deleted'
  and response_id=any(current_setting('test.ids')::uuid[])),10::bigint,'All ten deletions logged');
select is((select count(*) from public.survey_responses),3::bigint,'Future, exempt and already anonymized responses survived');
select results_eq($$select response_id from public.answers$$,$$select current_setting('test.recent')::uuid$$,
  'Only the newer answer survives');
select results_eq($$select a.response_id from public.answer_options o join public.answers a on a.id=o.answer_id$$,
  $$select current_setting('test.recent')::uuid$$,'Only the newer option selection survives');
select lives_ok($$select app_private.check_response_retention()$$,'Exempt records do not raise false alarms');

-- An earlier promise of anonymization must still win over the current default.
insert into public.survey_responses(survey_id,response_mode,submitted_at,respondent_name,respondent_email,metadata,privacy_notice_snapshot)
values (current_setting('test.form')::uuid,'identified',now()-interval '90 days','Test','example@example.test',
  '{"test":true}','{"retentionAction":"anonymize_response"}');
select results_eq($$select * from app_private.apply_due_response_retention(1000)$$,$$values (0,1)$$,
  'A response due exactly now follows the original anonymization action');
select is((select count(*) from public.survey_responses r join public.survey_privacy_events e on r.id=e.response_id
  where e.event_type='response_anonymized' and r.anonymized_at is not null and r.retention_due_at is null
    and r.respondent_name is null and r.respondent_email is null and r.created_by_account_id is null
    and r.metadata='{}'::jsonb),1::bigint,'Identity is cleared and anonymization logged');
select results_eq($$select * from app_private.apply_due_response_retention(1000)$$,$$values (0,0)$$,
  'Repeat cleanup does not change anything');
select lives_ok($$select app_private.check_response_retention()$$,'Anonymized rows remain exempt');
select * from finish();
rollback;
