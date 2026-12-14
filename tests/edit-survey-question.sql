-- Run with psql -v ON_ERROR_STOP=1 on a migrated local Supabase database.
begin;

insert into auth.users (id) values
  ('10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002');
insert into public.app_users (user_id) values
  ('20000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002');
insert into public.accounts (id) values
  ('20000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002');
insert into public.account_auth_users (auth_user_id, account_id) values
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002');
insert into public.surveys (id, owner_account_id, title, slug) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Test', 'test-question-edit');
insert into public.survey_sections (id, survey_id, title) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Test');
insert into public.questions (id, survey_id, section_id, sort_order, type, prompt, visualization_type, visualization_color_mode)
values ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000001', 3, 'free_text', 'Start', 'list', 'colorful');

-- updated_at uses now(), which is constant within this transaction.
create function pg_temp.edit(
  kind public.question_type default 'free_text',
  choices jsonb default '[]',
  variant public.question_scale_variant default null,
  lo integer default null, hi integer default null,
  version timestamptz default now()
) returns void language sql security invoker as $$
  select public.update_survey_question(
    '30000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
    version, kind, ' Oppdatert ', ' Beskrivelse ', false, true, lo, hi, variant, choices
  );
$$;

set local role anon;
do $$
begin
  perform pg_temp.edit();
  raise exception 'Anonymous edit was accepted';
exception when insufficient_privilege then null;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
do $$
begin
  perform pg_temp.edit();
  raise exception 'Non-owner edit was accepted';
exception when raise_exception then
  if sqlerrm not like 'Du har ikke tilgang%' then raise; end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
declare
  qid uuid := '50000000-0000-0000-0000-000000000001';
  choices jsonb := '[{"label":"Ja","value":"ja"},{"label":"Nei","value":"nei"}]';
  option_id uuid;
begin
  begin
    update public.questions set prompt = 'Direct edit' where id = qid;
    raise exception 'Direct structural update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform pg_temp.edit(version => now() - interval '1 minute');
    raise exception 'Stale edit was accepted';
  exception when raise_exception then
    if sqlerrm not like 'Spørsmålet er endret%' then raise; end if;
  end;
  perform pg_temp.edit('multiple_choice', choices);
  assert exists (
    select 1 from public.questions where id = qid and type = 'multiple_choice'
    and prompt = 'Oppdatert' and description = 'Beskrivelse' and not is_required and allow_multiple
    and visualization_type = 'bar' and visualization_color_mode = 'colorful'
    and sort_order = 3 and section_id = '40000000-0000-0000-0000-000000000001'
  );
  select id into option_id from public.question_options where question_id = qid and sort_order = 0;
  perform pg_temp.edit('multiple_choice', choices);
  assert exists (select 1 from public.question_options where id = option_id and label = 'Ja');

  update public.questions set visualization_type = 'pie' where id = qid;
  perform pg_temp.edit('likert_scale', '[]', 'stars', 1, 5);
  assert not exists (select 1 from public.question_options where question_id = qid);
  assert exists (select 1 from public.questions where id = qid and scale_variant = 'stars'
    and scale_min = 1 and scale_max = 5 and not allow_multiple and visualization_type = 'pie');
  begin
    perform pg_temp.edit('likert_scale', '[]', 'nps', 1, 5);
    raise exception 'Invalid NPS scale was accepted';
  exception when raise_exception then
    if sqlerrm not like 'Kontroller verdiene%' then raise; end if;
  end;
  perform pg_temp.edit('likert_scale', '[]', 'nps', 0, 10);
  begin
    perform pg_temp.edit('multiple_choice', jsonb_build_array(
      jsonb_build_object('label', 'Ja'), jsonb_build_object('label', repeat('X', 251))));
    raise exception 'Invalid option was accepted';
  exception when check_violation then null;
  end;
  assert exists (select 1 from public.questions where id = qid and scale_variant = 'nps');
  assert not exists (select 1 from public.question_options where question_id = qid);
  perform pg_temp.edit();
  assert exists (select 1 from public.questions where id = qid and type = 'free_text'
    and visualization_type = 'word_cloud' and scale_variant is null and scale_min is null and scale_max is null);
  perform pg_temp.edit('likert_scale', '[]', 'buttons', 2, 7);
  perform pg_temp.edit('multiple_choice', choices);
  assert exists (select 1 from public.questions where id = qid and type = 'multiple_choice'
    and scale_min is null and scale_max is null and scale_variant is null);
  perform pg_temp.edit('free_text');
  assert not exists (select 1 from public.question_options where question_id = qid);
end;
$$;

reset role;
create function pg_temp.expect_locked() returns void language plpgsql security invoker as $$
begin
  perform pg_temp.edit();
  raise exception 'Locked edit was accepted';
exception when raise_exception then
  if sqlerrm not like 'Bare utkast%' then raise; end if;
end;
$$;
-- A session or retained answer marker must block edits even with a stale draft status.
savepoint before_live;
insert into app_private.live_survey_sessions (survey_id, title, questions, privacy, expires_at, purge_at)
values ('30000000-0000-0000-0000-000000000001', 'Live', '[]', '{}', now() + interval '1 hour', now() + interval '1 day');
set local role authenticated;
select pg_temp.expect_locked();
reset role;
update app_private.live_survey_sessions set closed_at = now() where survey_id = '30000000-0000-0000-0000-000000000001';
insert into app_private.answered_surveys (survey_id) values ('30000000-0000-0000-0000-000000000001');
set local role authenticated;
select pg_temp.expect_locked();
rollback to before_live;

savepoint before_scale;
set local role authenticated;
select public.update_survey_question(
  '30000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
  now(), 'likert_scale', 'Anbefaling', null, true, false, 0, 10, 'nps', '[]', 'dont_know'
);
do $$
declare
  copy_id uuid := public.repeat_survey_once('30000000-0000-0000-0000-000000000001');
begin
  assert exists (select 1 from public.questions where survey_id = copy_id and scale_opt_out = 'dont_know');
end;
$$;
select public.publish_survey('30000000-0000-0000-0000-000000000001');
set local role anon;
set local request.jwt.claim.sub = '';
do $$
declare
  answer jsonb;
begin
  assert exists (select 1 from public.questions where id = '50000000-0000-0000-0000-000000000001'
    and scale_opt_out = 'dont_know');
  for answer in select value from jsonb_array_elements('[
    {"scaleOptOut":"not_applicable"},
    {"scaleOptOut":"dont_know","likertValue":0},
    {"scaleOptOut":"dont_know","freeText":"Invalid"}
  ]') loop
    begin
      perform public.submit_survey_response('test-question-edit', jsonb_build_array(
        answer || '{"questionId":"50000000-0000-0000-0000-000000000001"}'::jsonb));
      raise exception 'Invalid opt-out accepted';
    exception when raise_exception then
      if sqlerrm not like 'Ugyldig svaralternativ%' then raise; end if;
    end;
  end loop;
end;
$$;
select public.submit_survey_response('test-question-edit',
  '[{"questionId":"50000000-0000-0000-0000-000000000001","scaleOptOut":"dont_know"}]');
select public.submit_survey_response('test-question-edit',
  '[{"questionId":"50000000-0000-0000-0000-000000000001","likertValue":0}]');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
declare
  qid uuid := '50000000-0000-0000-0000-000000000001';
  session_id uuid;
  options jsonb;
begin
  assert (select count(*) from public.answers where question_id = qid) = 2;
  assert exists (select 1 from public.answers where question_id = qid and scale_opt_out = 'dont_know'
    and likert_value is null);
  assert exists (select 1 from public.answers where question_id = qid and scale_opt_out is null
    and likert_value = 0);
  session_id := public.start_live_survey('30000000-0000-0000-0000-000000000001');
  options := public.advance_live_survey(session_id, -1, false) #> '{results,0,question,options}';
  assert jsonb_array_length(options) = 12;
  assert options #>> '{11,value}' = 'dont_know';
  perform set_config('test.live_session_id', session_id::text, true);
end;
$$;
set local role anon;
set local request.jwt.claim.sub = '';
do $$
declare
  session_id uuid := current_setting('test.live_session_id')::uuid;
  voter uuid := gen_random_uuid();
  question jsonb := public.get_live_survey_status(session_id, voter) -> 'question';
  option_id uuid := (question #>> '{options,11,id}')::uuid;
begin
  assert public.submit_live_survey_vote(session_id, 0, (question->>'id')::uuid, option_id, voter) = option_id;
  assert public.get_live_survey_status(session_id, voter)->>'selectedOptionId' = option_id::text;
end;
$$;
rollback to before_scale;

set local role authenticated;
select public.publish_survey('30000000-0000-0000-0000-000000000001');
select pg_temp.expect_locked();
select public.stop_survey_publication('30000000-0000-0000-0000-000000000001', 'unpublish');
select pg_temp.edit();
select public.publish_survey('30000000-0000-0000-0000-000000000001');
set local role anon;
set local request.jwt.claim.sub = '';
select public.submit_survey_response(
  'test-question-edit',
  '[{"questionId":"50000000-0000-0000-0000-000000000001","freeText":"Godt samarbeid"}]',
  null, null, '{}', false
);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.expect_locked();
select public.stop_survey_publication('30000000-0000-0000-0000-000000000001', 'close');
select pg_temp.expect_locked();
update public.questions set visualization_type = 'list' where id = '50000000-0000-0000-0000-000000000001';
do $$
begin
  assert exists (select 1 from public.answers
    where question_id = '50000000-0000-0000-0000-000000000001' and free_text = 'Godt samarbeid');
end;
$$;
rollback;
