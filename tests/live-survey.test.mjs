import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SVARIO_LIVE_TEST_URL ?? 'http://127.0.0.1:54321';
const key = process.env.SVARIO_LIVE_TEST_KEY;
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname),
  'The live test creates fixtures and must run against a local Supabase instance.');
assert.ok(key, 'Set SVARIO_LIVE_TEST_KEY to the local Supabase publishable or anon key.');

function client() {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function read(request) {
  const { data, error } = await request;
  assert.ok(!error, error?.message);
  return data;
}

async function signUp() {
  const user = client();
  const { session } = await read(user.auth.signUp({
    email: `live-test-${randomUUID()}@example.com`,
    password: randomUUID(),
  }));
  assert.ok(session, 'The local instance must allow sign-ups without email confirmation.');
  await read(user.rpc('ensure_account_initialized_v2'));
  return user;
}

async function createSurvey(owner, draftOptions = {}, scaleOptions = {}) {
  const survey = await read(owner.rpc('create_survey_draft', {
    p_title: 'Liveøkt – automatisert test',
    p_slug: `live-test-${randomUUID()}`,
    p_response_mode: 'anonymous',
    ...draftOptions,
  }));
  const [choice, scale] = await read(owner.from('questions').insert([
    { survey_id: survey.id, type: 'multiple_choice', prompt: 'Vil du bli med?', sort_order: 0 },
    {
      survey_id: survey.id, type: 'likert_scale', prompt: 'Hvordan gikk det?', sort_order: 1,
      scale_min: 1, scale_max: 5, scale_variant: 'buttons',
      ...scaleOptions,
    },
  ]).select('id, sort_order').order('sort_order'));
  choice.options = await read(owner.from('question_options').insert([
    { question_id: choice.id, label: 'Ja', sort_order: 0 },
    { question_id: choice.id, label: 'Nei', sort_order: 1 },
  ]).select('id, sort_order').order('sort_order'));
  return { ...survey, questions: [choice, scale] };
}

test('respondent links survive publication and change only through confirmed renewal', async (t) => {
  const owner = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner, { p_slug: 'old-client-value' });
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
  assert.match(survey.slug, /^[a-f0-9]{32}$/);
  const lookup = (slug) => read(anonymous.rpc('get_published_survey', { p_slug: slug }));
  assert.equal(await lookup(survey.slug), null);
  await read(owner.rpc('publish_survey', { p_survey_id: survey.id }));
  const original = await lookup(survey.slug);
  assert.equal(original.questions[0].options[0].label, 'Ja');
  assert.equal(original.questions[1].scale_variant, 'buttons');
  assert.equal('owner_account_id' in original, false);
  assert.equal((await anonymous.from('surveys').select('slug')).error?.code, '42501');
  await read(submitOrdinaryResponse(anonymous, survey));
  const renew = () => owner.rpc('renew_survey_link', { p_survey_id: survey.id, p_expected_slug: survey.slug });
  const results = await Promise.all([renew(), renew()]);
  assert.equal(results.filter((r) => r.error).length, 1);
  const slug = results.find((r) => !r.error).data;
  assert.notEqual(slug, survey.slug);
  assert.equal(await lookup(survey.slug), null);
  assert.equal((await submitOrdinaryResponse(anonymous, survey)).status, 410);
  assert.equal((await lookup(slug)).id, survey.id);
  await read(submitOrdinaryResponse(anonymous, { ...survey, slug }));
  assert.equal((await read(owner.from('survey_responses').select('id').eq('survey_id', survey.id))).length, 2);
});

test('a live-only draft starts directly in the lobby and stays closed to ordinary responses', async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner, { p_live_only: true });
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));

  assert.equal(survey.status, 'draft');
  assert.equal(survey.live_only, true);
  assert.equal(survey.starts_at, null);
  assert.equal(survey.ends_at, null);

  const start = (actor) => actor.rpc('start_live_survey', { p_survey_id: survey.id });
  assert.ok((await start(outsider)).error);
  assert.ok((await start(anonymous)).error);

  const invalidDuration = await owner.from('surveys').update({ ends_at: new Date().toISOString() }).eq('id', survey.id);
  assert.equal(invalidDuration.error?.code, '23514');

  const sessionId = await read(start(owner));
  assert.equal(await read(start(owner)), sessionId);
  const ownerState = await read(owner.from('surveys').select('live_only,status').eq('id', survey.id).single());
  assert.deepEqual(ownerState, { live_only: true, status: 'published' });
  const ordinaryForm = () => read(anonymous.rpc('get_published_survey', { p_slug: survey.slug }));
  assert.equal(await ordinaryForm(), null);
  assert.equal((await anonymous.from('questions').select('id')).error?.code, '42501');
  const ordinaryAnswer = await anonymous.rpc('submit_survey_response', {
    p_survey_slug: survey.slug,
    p_answers: [
      { questionId: survey.questions[0].id, optionIds: [survey.questions[0].options[0].id] },
      { questionId: survey.questions[1].id, likertValue: 3 },
    ],
  });
  assert.equal(ordinaryAnswer.status, 410);

  const voterKey = randomUUID();
  const participant = () => read(anonymous.rpc('get_live_survey_status', {
    p_session_id: sessionId, p_voter_key: voterKey,
  }));
  assert.equal((await participant()).status, 'lobby');
  await read(owner.rpc('advance_live_survey', { p_session_id: sessionId, p_step: -1, p_finish: false }));
  assert.equal((await participant()).status, 'question');
  await read(owner.rpc('advance_live_survey', { p_session_id: sessionId, p_step: 0, p_finish: true }));
  assert.equal((await participant()).status, 'closed');
  assert.equal(await ordinaryForm(), null);

  const copyId = await read(owner.rpc('repeat_survey_once', { p_survey_id: survey.id }));
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: copyId })));
  assert.deepEqual(
    await read(owner.from('surveys').select('live_only,status').eq('id', copyId).single()),
    { live_only: true, status: 'draft' },
  );
});

function submitOrdinaryResponse(anonymous, survey) {
  const [choice, scale] = survey.questions;
  return anonymous.rpc('submit_survey_response', {
    p_survey_slug: survey.slug,
    p_answers: [
      { questionId: choice.id, optionIds: [choice.options[0].id] },
      { questionId: scale.id, likertValue: 5 },
    ],
  });
}

function publicationActions(actor, id) {
  return actor.rpc('list_survey_publication_actions', { p_survey_ids: [id] });
}

function stopPublication(actor, id, action) {
  return actor.rpc('stop_survey_publication', { p_survey_id: id, p_action: action });
}

test('only managers can withdraw unanswered surveys or close answered surveys', async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner);
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
  const publish = () => read(owner.rpc('publish_survey', { p_survey_id: survey.id }));
  const respondentLink = () => read(anonymous.rpc('get_published_survey', { p_slug: survey.slug }));
  const available = () => read(publicationActions(owner, survey.id));

  await publish();
  assert.equal((await respondentLink()).slug, survey.slug);
  assert.deepEqual(await available(), [{ survey_id: survey.id, action: 'unpublish' }]);
  assert.deepEqual(await read(publicationActions(outsider, survey.id)), []);
  assert.ok((await publicationActions(anonymous, survey.id)).error);
  assert.ok((await stopPublication(outsider, survey.id, 'unpublish')).error);
  assert.ok((await stopPublication(anonymous, survey.id, 'unpublish')).error);
  assert.ok((await stopPublication(owner, survey.id, 'close')).error);
  assert.ok((await owner.from('surveys').update({ status: 'closed' }).eq('id', survey.id)).error);

  const draft = await read(stopPublication(owner, survey.id, 'unpublish'));
  assert.equal(draft.status, 'draft');
  assert.equal(draft.published_at, null);
  assert.equal(draft.slug, survey.slug);
  assert.deepEqual(await available(), []);
  assert.equal(await respondentLink(), null);
  assert.equal((await submitOrdinaryResponse(anonymous, survey)).status, 410);
  await read(owner.from('surveys').update({ title: 'Redigert utkast' }).eq('id', survey.id));

  const publishedAgain = await publish();
  assert.equal(publishedAgain.slug, survey.slug);
  assert.equal(publishedAgain.title, 'Redigert utkast');
  assert.equal((await respondentLink()).slug, survey.slug);

  const responseId = await read(submitOrdinaryResponse(anonymous, survey));
  assert.deepEqual(await available(), [{ survey_id: survey.id, action: 'close' }]);
  assert.match((await stopPublication(owner, survey.id, 'unpublish')).error?.message ?? '', /har fått svar/);
  assert.ok((await stopPublication(outsider, survey.id, 'close')).error);
  const closed = await read(stopPublication(owner, survey.id, 'close'));
  assert.equal(closed.status, 'closed');
  assert.ok(closed.closed_at);
  assert.equal(closed.published_at, publishedAgain.published_at);
  assert.equal(closed.slug, survey.slug);
  assert.equal(await respondentLink(), null);
  assert.equal((await submitOrdinaryResponse(anonymous, survey)).status, 410);
  assert.deepEqual(await read(owner.from('survey_responses').select('id').eq('survey_id', survey.id)),
    [{ id: responseId }]);
  assert.equal((await read(owner.from('answers').select('id').eq('response_id', responseId))).length, 2);
});

test('a first response racing with withdrawal can never be saved for a draft', async (t) => {
  const owner = await signUp();
  const anonymous = client();
  for (let i = 0; i < 5; i++) {
    const survey = await createSurvey(owner);
    t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
    await read(owner.rpc('publish_survey', { p_survey_id: survey.id }));
    const [withdraw, submit] = await Promise.all([
      stopPublication(owner, survey.id, 'unpublish'),
      submitOrdinaryResponse(anonymous, survey),
    ]);
    const [state, responses] = await Promise.all([
      read(owner.from('surveys').select('status').eq('id', survey.id).single()),
      read(owner.from('survey_responses').select('id').eq('survey_id', survey.id)),
    ]);
    if (!withdraw.error) {
      assert.equal(state.status, 'draft');
      assert.equal(submit.status, 410);
      assert.equal(responses.length, 0);
    } else {
      assert.equal(state.status, 'published');
      assert.equal(responses.length, 1);
      assert.equal(responses[0].id, submit.data);
      assert.match(withdraw.error.message, /har fått svar/);
    }
  }
});

test('a manager can reopen a closed survey on the same link with the original answers', async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const anonymous = client();
  const startsAt = new Date(Date.now() - 86_400_000).toISOString();
  const endsAt = new Date(Date.now() + 86_400_000).toISOString();
  const survey = await createSurvey(owner, { p_starts_at: startsAt, p_ends_at: endsAt });
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
  const reopen = (actor) => actor.rpc('reopen_survey', { p_survey_id: survey.id });
  const setSchedule = (changes) => read(owner.from('surveys').update(changes).eq('id', survey.id));
  const listResponses = () => read(owner.from('survey_responses').select('id').eq('survey_id', survey.id));
  const publicLink = () => read(anonymous.rpc('get_published_survey', { p_slug: survey.slug }));

  assert.ok((await reopen(owner)).error);
  const published = await read(owner.rpc('publish_survey', { p_survey_id: survey.id }));
  const originalResponse = await read(submitOrdinaryResponse(anonymous, survey));
  await read(stopPublication(owner, survey.id, 'close'));
  assert.equal(await publicLink(), null);
  assert.deepEqual(await read(publicationActions(owner, survey.id)), [{ survey_id: survey.id, action: 'reopen' }]);
  assert.deepEqual(await read(publicationActions(outsider, survey.id)), []);
  assert.ok((await reopen(outsider)).error);
  assert.ok((await reopen(anonymous)).error);

  await setSchedule({ ends_at: new Date(Date.now() - 3600_000).toISOString() });
  assert.match((await reopen(owner)).error?.message ?? '', /Sluttdatoen har passert/);
  await setSchedule({ starts_at: new Date(Date.now() + 3600_000).toISOString(), ends_at: endsAt });
  assert.match((await reopen(owner)).error?.message ?? '', /Startdatoen ligger frem i tid/);
  assert.equal(await publicLink(), null);
  await setSchedule({ starts_at: startsAt });

  const reopened = await read(reopen(owner));
  assert.equal(reopened.status, 'published');
  assert.equal(reopened.closed_at, null);
  assert.equal(reopened.slug, survey.slug);
  assert.equal(reopened.published_at, published.published_at);
  assert.equal(reopened.starts_at, published.starts_at);
  assert.equal(reopened.ends_at, published.ends_at);
  assert.deepEqual(await listResponses(), [{ id: originalResponse }]);
  assert.equal((await read(owner.from('answers').select('id').eq('response_id', originalResponse))).length, 2);
  assert.equal((await publicLink()).slug, survey.slug);
  const newResponse = await read(submitOrdinaryResponse(anonymous, survey));
  assert.deepEqual(new Set((await listResponses()).map(({ id }) => id)), new Set([originalResponse, newResponse]));
  assert.deepEqual(await read(publicationActions(owner, survey.id)), [{ survey_id: survey.id, action: 'close' }]);
  assert.ok((await reopen(owner)).error);
});

test('active live rooms must be finished first and their votes count as answers', async (t) => {
  const owner = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner, { p_live_only: true });
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
  const sessionId = await read(owner.rpc('start_live_survey', { p_survey_id: survey.id }));
  const advance = (step, finish) => read(owner.rpc('advance_live_survey', {
    p_session_id: sessionId, p_step: step, p_finish: finish,
  }));
  const voterKey = randomUUID();

  assert.deepEqual(await read(publicationActions(owner, survey.id)), []);
  assert.match((await stopPublication(owner, survey.id, 'unpublish')).error?.message ?? '', /Avslutt den aktive liveøkten/);
  await advance(-1, false);
  const state = await read(anonymous.rpc('get_live_survey_status', {
    p_session_id: sessionId, p_voter_key: voterKey,
  }));
  await read(anonymous.rpc('submit_live_survey_vote', {
    p_session_id: sessionId, p_step: 0, p_question_id: state.question.id,
    p_option_id: state.question.options[0].id, p_voter_key: voterKey,
  }));
  await advance(0, true);
  assert.deepEqual(await read(publicationActions(owner, survey.id)), [{ survey_id: survey.id, action: 'close' }]);
  const sessionSummary = () => read(owner.rpc('get_live_survey_host', { p_session_id: sessionId }));
  const summaryBeforeClose = await sessionSummary();
  assert.equal((await read(stopPublication(owner, survey.id, 'close'))).status, 'closed');
  assert.deepEqual(await sessionSummary(), summaryBeforeClose);
  assert.deepEqual(await read(publicationActions(owner, survey.id)), []);
  assert.match((await owner.rpc('reopen_survey', { p_survey_id: survey.id })).error?.message ?? '', /liveøkt/);

  const outsider = await signUp();
  const latest = (actor) => actor.rpc('latest_live_survey_sessions', { p_survey_ids: [survey.id] });
  const start = (actor) => actor.rpc('start_live_survey', { p_survey_id: survey.id, p_moderate_text: true });
  assert.ok((await latest(anonymous)).error);
  assert.deepEqual(await read(latest(outsider)), []);
  const [ended] = await read(latest(owner));
  assert.equal(ended.status, 'closed');
  assert.ok(ended.endedAt && ended.hasAnswers);
  assert.equal(state.privacy.retentionDays, 730);
  // created_at uses transaction time, while purge_at uses the start of the statement.
  assert.ok(Math.abs(Date.parse(ended.purgeAt) - Date.parse(ended.createdAt) - 730 * 86400000) < 1000);
  assert.ok((await start(anonymous)).error);
  assert.ok((await start(outsider)).error);
  const [id, retry] = await Promise.all([read(start(owner)), read(start(owner))]);
  assert.notEqual(id, sessionId);
  assert.equal(retry, id);
  const [lobby] = await read(latest(owner));
  assert.equal(lobby.id, id);
  assert.equal(lobby.status, 'lobby');
  assert.equal(lobby.hasAnswers, false);
  const empty = await read(owner.rpc('advance_live_survey', { p_session_id: id, p_step: -1, p_finish: false }));
  assert.deepEqual(empty.results[0].counts, {});
  assert.equal((await read(latest(owner)))[0].status, 'question');
  assert.equal((await read(anonymous.rpc('get_live_survey_status', {
    p_session_id: sessionId, p_voter_key: voterKey,
  }))).status, 'closed');
  assert.equal((await submitOrdinaryResponse(anonymous, survey)).status, 410);
  await read(owner.rpc('advance_live_survey', { p_session_id: id, p_step: 0, p_finish: true }));
  assert.deepEqual(await sessionSummary(), summaryBeforeClose);
  const history = await read(owner.rpc('list_live_survey_sessions', { p_survey_id: survey.id }));
  assert.equal(history.length, 2);
  assert.equal(history[0].hasAnswers, false);
  assert.deepEqual(history[1], ended);
});

test('new live rooms honor shorter privacy periods and cannot restart closed ordinary surveys', async (t) => {
  const owner = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner);
  const args = { p_survey_id: survey.id };
  t.after(() => read(owner.rpc('delete_survey', args)));
  await read(owner.rpc('update_survey_privacy_settings', {
    ...args, p_enabled: true, p_personal_data_expected: false, p_controller_name: 'Demo',
    p_controller_contact: 'demo@example.com', p_purpose: 'Evaluering', p_legal_basis: 'legitimate_interests',
    p_legal_basis_note: 'Evaluering av kurs', p_consent_text: null, p_retention_days: 90,
    p_retention_action: 'delete_response', p_respondent_notice: 'Kort lagringstid', p_retention_change_reason: null,
  }));
  await read(owner.rpc('publish_survey', args));
  const id = await read(owner.rpc('start_live_survey', args));
  const { privacy } = await read(anonymous.rpc('get_live_survey_status', {
    p_session_id: id, p_voter_key: randomUUID(),
  }));
  assert.equal(privacy.retentionDays, 90);
  const [round] = await read(owner.rpc('list_live_survey_sessions', args));
  assert.ok(Math.abs(Date.parse(round.purgeAt) - Date.parse(round.createdAt) - 90 * 86400000) < 1000);
  await read(owner.rpc('advance_live_survey', { p_session_id: id, p_step: -1, p_finish: true }));
  await read(submitOrdinaryResponse(anonymous, survey));
  await read(stopPublication(owner, survey.id, 'close'));
  assert.ok((await owner.rpc('start_live_survey', args)).error);
});

function timed(task) {
  const start = performance.now();
  return Promise.resolve(task).then((value) => ({ value, ms: performance.now() - start }));
}

function percentile95(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]);
}

test('50 anonymous browsers vote in a live survey with single-choice and Likert questions', { timeout: 60_000 }, async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const survey = await createSurvey(owner);
  t.after(async () => {
    await read(owner.rpc('delete_survey', { p_survey_id: survey.id }));
  });

  const start = (actor = owner) => actor.rpc('start_live_survey', { p_survey_id: survey.id });
  const list = (actor = owner) => actor.rpc('list_live_survey_sessions', { p_survey_id: survey.id });

  assert.match((await start()).error?.message ?? '', /publisert/);
  await read(owner.rpc('publish_survey', { p_survey_id: survey.id }));
  assert.ok((await start(outsider)).error);
  assert.ok((await list(outsider)).error);

  // The production app uses the same anonymous client role and polls every 2 seconds.
  const voters = Array.from({ length: 50 }, () => ({ actor: client(), key: randomUUID() }));
  const [voter] = voters;
  assert.ok((await start(voter.actor)).error);
  const [id, duplicateStart] = await Promise.all([read(start()), read(start())]);
  assert.equal(id, duplicateStart);

  function host(actor = owner) {
    return actor.rpc('get_live_survey_host', { p_session_id: id });
  }
  function advance(step, finish = false, actor = owner) {
    return actor.rpc('advance_live_survey', { p_session_id: id, p_step: step, p_finish: finish });
  }
  function state({ actor, key: voterKey }) {
    return read(actor.rpc('get_live_survey_status', { p_session_id: id, p_voter_key: voterKey }));
  }
  function vote({ actor, key: voterKey }, step, question, option) {
    return actor.rpc('submit_live_survey_vote', {
      p_session_id: id, p_step: step, p_question_id: question.id,
      p_option_id: option.id, p_voter_key: voterKey,
    });
  }
  const [first, second] = survey.questions;
  const [optionA, optionB] = first.options;

  assert.equal(await read(host(outsider)), null);
  assert.ok((await host(voter.actor)).error);
  assert.ok((await advance(-1, false, outsider)).error);
  assert.ok((await advance(-1, false, voter.actor)).error);
  assert.ok((await vote(voter, 0, first, optionA)).error);

  const lobby = await Promise.all(voters.map(state));
  assert.ok(lobby.every((data) => data.status === 'lobby' && data.question === null));

  const opened = await read(advance(-1));
  assert.equal(opened.results[0].question.id, first.id);
  assert.deepEqual(opened.results[0].counts, {});
  assert.ok((await advance(-1)).error, 'A stale host tab cannot skip a question.');

  const pollTimes = [];
  for (let round = 0; round < 3; round += 1) {
    const polls = await Promise.all(voters.map((participant) => timed(state(participant))));
    for (const { value, ms } of polls) {
      assert.equal(value.question.id, first.id);
      assert.equal(value.selectedOptionId, null);
      assert.ok(!Object.hasOwn(value, 'results'));
      pollTimes.push(ms);
    }
    if (round < 2) await delay(2_000);
  }

  assert.ok((await vote(voter, 0, first, { id: randomUUID() })).error);
  const votes = await Promise.all(voters.map((participant, index) =>
    timed(read(vote(participant, 0, first, index < 30 ? optionA : optionB))),
  ));
  assert.equal(votes.filter(({ value }) => value === optionA.id).length, 30);
  assert.equal(votes.filter(({ value }) => value === optionB.id).length, 20);

  const retried = await Promise.all(Array.from({ length: 10 }, () => read(vote(voter, 0, first, optionB))));
  assert.ok(retried.every((optionId) => optionId === optionA.id));
  assert.equal((await state({ ...voter, actor: client() })).selectedOptionId, optionA.id);
  assert.deepEqual((await read(host())).results[0].counts, { [optionA.id]: 30, [optionB.id]: 20 });

  const next = await read(advance(0));
  const scale = next.results[0].question;
  assert.equal(scale.id, second.id);
  assert.equal(scale.scaleVariant, 'buttons');
  assert.deepEqual(scale.options.map(({ value, label }) => [value, label]), [
    [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'],
  ]);
  const lowest = scale.options[0];
  const highest = scale.options[4];
  assert.ok((await vote({ actor: client(), key: randomUUID() }, 0, first, optionA)).error);
  assert.equal(await read(vote(voter, 0, first, optionA)), optionA.id);
  const followUps = await Promise.all(voters.map(state));
  for (const data of followUps) {
    assert.deepEqual(data.question, scale);
    assert.equal(data.selectedOptionId, null);
  }

  assert.ok((await vote(voter, 1, scale, optionA)).error);
  assert.equal(await read(vote(voter, 1, scale, highest)), highest.id);
  assert.equal(await read(vote(voter, 1, scale, lowest)), highest.id);
  assert.deepEqual((await read(host())).results[0].counts, { [highest.id]: 1 });
  assert.equal((await state({ ...voter, actor: client() })).selectedOptionId, highest.id);

  const [finish, ...racingVotes] = await Promise.all([
    read(advance(1, true)),
    ...voters.slice(1).map((participant) => vote(participant, 1, scale, lowest)),
  ]);
  const accepted = racingVotes.filter(({ error }) => !error).length;
  assert.ok(racingVotes.every(({ error }) => !error || /stengt/.test(error.message)));
  assert.equal(finish.status, 'closed');
  assert.equal(finish.results[1].counts[lowest.id] ?? 0, accepted);
  assert.equal(finish.results[1].counts[highest.id], 1);
  assert.ok((await vote({ actor: client(), key: randomUUID() }, 1, scale, lowest)).error);
  assert.equal((await state(voter)).status, 'closed');
  assert.equal((await read(list()))[0].status, 'closed');

  // Another run gets its own QR URL and doesn't inherit the previous results.
  const newId = await read(start());
  assert.notEqual(newId, id);
  assert.deepEqual((await read(owner.rpc('get_live_survey_host', { p_session_id: newId }))).results, []);

  const ordinary = await read(owner.from('survey_responses').select('id').eq('survey_id', survey.id));
  assert.equal(ordinary.length, 0);
  t.diagnostic(`50 simultaneous voters. Local p95 status read: ${percentile95(pollTimes)} ms. Local p95 vote: ${percentile95(votes.map(({ ms }) => ms))} ms.`);
});

test('50 participants move from choice to moderated text to scale, with private review and a stable summary',
  { timeout: 60_000 }, async (t) => {
    const owner = await signUp();
    const outsider = await signUp();
    const survey = await createSurvey(owner, { p_live_only: true }, { sort_order: 2, scale_opt_out: 'dont_know' });
    const surveyArgs = { p_survey_id: survey.id };
    t.after(() => read(owner.rpc('delete_survey', surveyArgs)));
    const [choice, scale] = survey.questions;
    const text = await read(owner.from('questions').insert({
      survey_id: survey.id, type: 'free_text', visualization_type: 'word_cloud', prompt: 'Hva sitter du igjen med?', sort_order: 1,
    }).select('id').single());
    const voters = Array.from({ length: 50 }, () => ({ actor: client(), key: randomUUID() }));
    const [first, second] = voters;
    const session = { p_session_id: await read(owner.rpc('start_live_survey', surveyArgs)) };
    const startAgain = { ...surveyArgs, p_moderate_text: false };
    assert.ok((await outsider.rpc('start_live_survey', startAgain)).error);
    assert.equal(await read(owner.rpc('start_live_survey', startAgain)), session.p_session_id);
    const advance = (step, finish = false) => read(owner.rpc('advance_live_survey', {
      ...session, p_step: step, p_finish: finish,
    }));
    const host = () => read(owner.rpc('get_live_survey_host', session));
    const queue = (actor = owner) => actor.rpc('get_live_survey_moderation', session);
    const status = ({ actor, key }) => read(actor.rpc('get_live_survey_status', { ...session, p_voter_key: key }));
    const send = ({ actor, key }, answer, step = 1, question = text) => actor.rpc('submit_live_survey_text', {
      ...session, p_step: step, p_question_id: question.id, p_voter_key: key, p_text: answer,
    });
    const review = (actor, id, approve, step = 1) => actor.rpc('moderate_live_survey_text', {
      ...session, p_step: step, p_answer_id: id, p_approve: approve,
    });

    assert.equal((await read(queue())).prompt, null);
    assert.equal((await host()).moderateText, true, 'Retry cannot disable moderation');
    assert.equal((await read(owner.rpc('list_live_survey_sessions', surveyArgs)))[0].moderateText, true);
    assert.ok((await send(first, 'For tidlig')).error);
    await advance(-1);
    assert.ok((await send(first, 'Feil spørsmål', 0, choice)).error);
    await read(first.actor.rpc('submit_live_survey_vote', {
      ...session, p_step: 0, p_question_id: choice.id, p_option_id: choice.options[0].id, p_voter_key: first.key,
    }));
    const opened = await advance(0);
    assert.equal(opened.results[0].question.type, 'free_text');
    assert.deepEqual(opened.results[0].question.options, []);
    assert.ok((await send(first, 'Feil ID', 1, scale)).error);
    assert.ok((await first.actor.rpc('submit_live_survey_vote', {
      ...session, p_step: 1, p_question_id: text.id, p_option_id: choice.options[0].id, p_voter_key: first.key,
    })).error);
    for (const invalid of [null, '   \n ', '7!', 'ø'.repeat(141)]) {
      assert.ok((await send(first, invalid)).error);
    }
    assert.equal((await status(first)).textSubmitted, false);
    const votes = await Promise.all(voters.map((voter, i) => timed(read(send(voter, `  blåbær ${i}  `)))));
    assert.ok(votes.every(({ value }) => value === true));
    assert.deepEqual((await host()).results[0].texts, []);
    assert.equal((await host()).results[0].pendingCount, 50);
    assert.equal(await read(first.actor.rpc('send_live_survey_reactions', {
      ...session, p_step: 1, p_voter_key: first.key, p_reaction_key: opened.reactionKey,
      p_reactions: ['clap', 'clap'],
    })), true);
    assert.deepEqual((await host()).reactionCounts, { clap: 2 });
    assert.deepEqual((await host()).results[0].texts, []);
    assert.ok(!JSON.stringify(await host()).includes('blåbær'));
    assert.equal((await status({ ...first, actor: client() })).textSubmitted, true);
    assert.equal((await status({ ...first, key: randomUUID() })).textSubmitted, false);
    assert.ok((await queue(first.actor)).error);
    assert.equal(await read(queue(outsider)), null);
    for (const actor of [owner, outsider, first.actor]) {
      assert.ok((await actor.schema('app_private').from('live_survey_text_answers').select('*')).error);
    }
    const pending = (await read(queue())).answers;
    assert.equal(pending.length, 50);
    assert.deepEqual(Object.keys(pending[0]).sort(), ['approved', 'id', 'text']);
    const id = (i) => pending.find((answer) => answer.text === `blåbær ${i}`).id;
    assert.ok((await review(first.actor, id(0), true)).error);
    assert.ok((await review(outsider, id(0), true)).error);
    assert.ok((await review(owner, id(0), true, 2)).error);
    await read(review(owner, id(0), true));
    await read(review(owner, id(1), false));
    assert.ok((await review(owner, id(1), true)).error);
    await read(send(first, 'Endret etter godkjenning'));
    await read(send(second, 'Prøv på nytt etter avvisning'));
    assert.equal((await status(second)).textSubmitted, true);
    assert.ok(!JSON.stringify(await status(first)).includes('blåbær'));
    assert.equal((await read(queue())).answers.length, 49);
    assert.deepEqual((await host()).results[0].texts, [{ text: 'blåbær 0' }]);
    assert.equal((await host()).results[0].pendingCount, 48);

    const stillOpen = await advance(1);
    assert.equal(stillOpen.step, 1, 'A stale presenter cannot discard pending answers without confirmation');
    assert.equal(stillOpen.results[0].pendingCount, 48);
    assert.equal((await advance(1, true)).status, 'question');
    const next = await read(owner.rpc('advance_live_survey', {
      ...session, p_step: 1, p_finish: false, p_discard_pending: true,
    }));
    assert.ok((await review(owner, id(2), true)).error);
    assert.ok((await send({ ...first, key: randomUUID() }, 'For sent')).error);
    assert.equal((await status(first)).textSubmitted, false);
    assert.deepEqual((await read(queue())).answers, []);
    const optOut = next.results[0].question.options.at(-1);
    assert.equal(optOut.value, 'dont_know');
    await read(first.actor.rpc('submit_live_survey_vote', {
      ...session, p_step: 2, p_question_id: scale.id, p_option_id: optOut.id, p_voter_key: first.key,
    }));
    const summary = await advance(2, true);
    assert.equal(summary.results[0].counts[choice.options[0].id], 1);
    assert.deepEqual(summary.results[1].texts, [{ text: 'blåbær 0' }]);
    assert.equal(summary.results[1].pendingCount, 0);
    assert.equal(summary.results[2].counts[optOut.id], 1);
    assert.equal((await read(queue())).closed, true);
    assert.deepEqual(await host(), summary);
    t.diagnostic(`50 simultaneous text submissions. Local p95: ${percentile95(votes.map(({ ms }) => ms))} ms.`);
  });

test('cloud modes belong to each question, and only the host can switch the current live cloud', async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const anonymous = client();
  const survey = await createSurvey(owner);
  const surveyArgs = { p_survey_id: survey.id };
  t.after(() => read(owner.rpc('delete_survey', surveyArgs)));
  const [first, second] = await read(owner.from('questions').insert([2, 3].map((sort_order) => ({
    survey_id: survey.id, sort_order, type: 'free_text', visualization_type: 'word_cloud',
    prompt: 'Hva synes du ' + sort_order + '?', is_required: false,
  }))).select('id, prompt, updated_at, word_cloud_mode, sort_order').order('sort_order'));
  assert.equal(first.word_cloud_mode, 'answers');
  const edit = {
    ...surveyArgs, p_question_id: second.id, p_expected_updated_at: second.updated_at,
    p_type: 'free_text', p_prompt: second.prompt, p_description: null, p_is_required: false,
    p_allow_multiple: false, p_scale_min: null, p_scale_max: null, p_scale_variant: null,
    p_scale_opt_out: null, p_options: [], p_word_cloud_mode: 'words',
  };
  for (const actor of [anonymous, outsider]) {
    assert.ok((await actor.rpc('update_survey_question', edit)).error);
  }
  await read(owner.rpc('update_survey_question', edit));
  assert.ok((await owner.rpc('update_survey_question', edit)).error);
  // Saving from an older client must not reset the display preference.
  const { p_word_cloud_mode, ...oldEdit } = edit;
  const current = await read(owner.from('questions').select('updated_at').eq('id', second.id).single());
  await read(owner.rpc('update_survey_question', { ...oldEdit, p_expected_updated_at: current.updated_at }));
  const modes = async (id = survey.id) => (await read(owner.from('questions').select('word_cloud_mode, sort_order')
    .eq('survey_id', id).eq('type', 'free_text').order('sort_order'))).map((q) => q.word_cloud_mode);
  assert.deepEqual(await modes(), ['answers', 'words']);
  const repeated = await read(owner.rpc('repeat_survey_once', surveyArgs));
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: repeated })));
  assert.deepEqual(await modes(repeated), ['answers', 'words']);

  await read(owner.rpc('publish_survey', surveyArgs));
  const session = { p_session_id: await read(owner.rpc('start_live_survey', { ...surveyArgs, p_moderate_text: true })) };
  const advance = (p_step, p_finish = false) => read(owner.rpc('advance_live_survey', { ...session, p_step, p_finish }));
  const switchMode = (actor, p_step, p_mode) => actor.rpc('set_live_survey_word_cloud_mode', {
    ...session, p_step, p_mode,
  });
  await advance(-1);
  assert.ok((await switchMode(owner, 0, 'words')).error);
  await advance(0);
  assert.equal((await advance(1)).results[0].question.wordCloudMode, 'answers');
  await read(anonymous.rpc('submit_live_survey_text', {
    ...session, p_voter_key: randomUUID(), p_question_id: first.id, p_step: 2, p_text: 'mamma og pappa',
  }));
  for (const actor of [anonymous, outsider]) {
    assert.ok((await switchMode(actor, 2, 'words')).error);
  }
  const hidden = await read(switchMode(owner, 2, 'words'));
  assert.equal(hidden.results[0].pendingCount, 1);
  assert.deepEqual(hidden.results[0].texts, []);
  const queue = await read(owner.rpc('get_live_survey_moderation', session));
  await read(owner.rpc('moderate_live_survey_text', {
    ...session, p_step: 2, p_answer_id: queue.answers[0].id, p_approve: true,
  }));
  const visible = await read(switchMode(owner, 2, 'answers'));
  assert.deepEqual(visible.results[0].texts, [{ text: 'mamma og pappa' }]);
  assert.equal((await advance(2)).results[0].question.wordCloudMode, 'words');
  assert.ok((await switchMode(owner, 2, 'words')).error);
  await read(switchMode(owner, 3, 'answers'));
  const closed = await advance(3, true);
  assert.deepEqual(closed.results.slice(2).map((r) => r.question.wordCloudMode), ['answers', 'answers']);
  assert.ok((await switchMode(owner, 3, 'words')).error);
  assert.deepEqual(await modes(), ['answers', 'words']);
  await read(submitOrdinaryResponse(anonymous, survey));
  const update = (actor) => actor.from('questions').update({ word_cloud_mode: 'words' })
    .eq('id', first.id).select('id').single();
  for (const actor of [anonymous, outsider]) assert.ok((await update(actor)).error);
  await read(update(owner));
  assert.deepEqual(await modes(), ['words', 'words']);
  const saved = await read(owner.rpc('get_live_survey_host', session));
  assert.equal(saved.results[2].question.wordCloudMode, 'answers');
});

test('direct text mode supports removal and remembers the first anonymous response', async (t) => {
  const owner = await signUp();
  const actor = client();
  const survey = await createSurvey(owner, { p_live_only: true });
  const surveyArgs = { p_survey_id: survey.id };
  t.after(() => read(owner.rpc('delete_survey', surveyArgs)));
  const { id } = await read(owner.from('questions').insert({
    survey_id: survey.id, type: 'free_text', visualization_type: 'word_cloud', prompt: 'Ett ord?', sort_order: 2,
  }).select('id').single());
  const session = { p_session_id: await read(owner.rpc('start_live_survey', { ...surveyArgs, p_moderate_text: false })) };
  for (const step of [-1, 0, 1]) {
    await read(owner.rpc('advance_live_survey', { ...session, p_step: step, p_finish: false }));
  }
  const host = () => read(owner.rpc('get_live_survey_host', session));
  const answer = { ...session, p_voter_key: randomUUID(), p_question_id: id, p_step: 2, p_text: 'Æ'.repeat(140) };
  await Promise.all(Array.from({ length: 5 }, () => read(actor.rpc('submit_live_survey_text', answer))));
  assert.equal((await host()).moderateText, false);
  assert.deepEqual((await host()).results[0].texts, [{ text: answer.p_text }]);
  const queue = await read(owner.rpc('get_live_survey_moderation', session));
  assert.equal(queue.answers[0].approved, true);
  await read(owner.rpc('moderate_live_survey_text', {
    ...session, p_step: 2, p_answer_id: queue.answers[0].id, p_approve: false,
  }));
  await read(actor.rpc('submit_live_survey_text', answer));
  assert.deepEqual((await host()).results[0].texts, []);
  await read(owner.rpc('advance_live_survey', { ...session, p_step: 2, p_finish: true }));
  assert.ok((await actor.rpc('submit_live_survey_text', { ...answer, p_voter_key: randomUUID() })).error);
  assert.deepEqual(await read(publicationActions(owner, survey.id)), [{ survey_id: survey.id, action: 'close' }]);
});

test('only voters can react, and 50 simultaneous bursts stay separate from answers', { timeout: 60000 }, async (t) => {
  const owner = await signUp();
  const outsider = await signUp();
  const survey = await createSurvey(owner, { p_live_only: true });
  t.after(() => read(owner.rpc('delete_survey', { p_survey_id: survey.id })));
  const session = { p_session_id: await read(owner.rpc('start_live_survey', { p_survey_id: survey.id })) };
  const voters = Array.from({ length: 50 }, () => ({ actor: client(), key: randomUUID() }));
  const [first] = voters;
  const host = () => read(owner.rpc('get_live_survey_host', session));
  const status = () => read(first.actor.rpc('get_live_survey_status', { ...session, p_voter_key: first.key }));
  const toggle = (actor, enabled) => actor.rpc('set_live_survey_reactions', { ...session, p_enabled: enabled });
  const advance = (step) => read(owner.rpc('advance_live_survey', {
    ...session, p_step: step, p_finish: step === 1,
  }));
  const vote = ({ actor, key }, step, question = survey.questions[step]) => read(actor.rpc('submit_live_survey_vote', {
    ...session, p_step: step, p_voter_key: key, p_question_id: survey.questions[step].id,
    p_option_id: question.options[0].id,
  }));
  const react = ({ actor, key }, step, reactionKey, reactions = ['like']) => read(actor.rpc('send_live_survey_reactions', {
    ...session, p_step: step, p_voter_key: key, p_reaction_key: reactionKey, p_reactions: reactions,
  }));

  for (const actor of [owner, outsider, first.actor]) {
    assert.ok((await actor.schema('app_private').from('live_survey_reactions').select('*')).error);
  }
  assert.ok((await toggle(outsider, false)).error);
  assert.ok((await toggle(first.actor, false)).error);
  assert.equal((await status()).reactionKey, null);
  assert.equal(await react(first, -1, (await host()).reactionKey), false);
  assert.equal((await read(toggle(owner, false))).reactionKey, null);
  await advance(-1);
  assert.equal((await status()).reactionKey, null);
  const { reactionKey } = await read(toggle(owner, true));
  assert.ok(reactionKey);
  assert.equal((await status()).reactionKey, reactionKey);
  assert.equal(await react(first, 0, reactionKey), false);
  await Promise.all(voters.map(voter => vote(voter, 0)));
  for (const invalid of [[], ['arbitrary text'], ['like', null], Array(13).fill('like')]) {
    assert.equal(await react(first, 0, reactionKey, invalid), false);
  }
  const burst = Array(10).fill('like').concat('fire', 'heart');
  const batches = await Promise.all(voters.map(v => timed(react(v, 0, reactionKey, burst))));
  assert.ok(batches.every(({value}) => value === true));
  const before = await host();
  assert.deepEqual(before.reactionCounts, { like: 500, fire: 50, heart: 50 });
  assert.deepEqual(before.results[0].counts, { [survey.questions[0].options[0].id]: 50 });
  assert.ok(!Object.hasOwn(await status(), 'reactionCounts'));
  await delay(700);
  const rapid = await Promise.all(Array.from({length: 5}, () => react(first, 0, reactionKey, ['clap', 'heart'])));
  assert.equal(rapid.filter(Boolean).length, 1);
  assert.deepEqual((await host()).reactionCounts, { like: 500, fire: 50, heart: 51, clap: 1 });
  assert.equal((await read(toggle(owner, false))).reactionCounts, null);
  assert.equal(await react(first, 0, reactionKey), false);
  const resumed = await read(toggle(owner, true));
  assert.notEqual(resumed.reactionKey, reactionKey);
  assert.equal(await react(first, 0, reactionKey), false);
  assert.deepEqual(resumed.reactionCounts, {});
  assert.equal(await react(first, 0, resumed.reactionKey), true);
  const scaleSlide = await advance(0);
  assert.deepEqual(scaleSlide.reactionCounts, {});
  assert.equal(await react(first, 0, resumed.reactionKey), false);
  assert.equal(await react(first, 1, resumed.reactionKey), false);
  await vote(first, 1, scaleSlide.results[0].question);
  assert.equal(await react(first, 1, resumed.reactionKey), true);
  const closed = await advance(1);
  assert.equal(closed.reactionCounts, null);
  assert.equal(closed.reactionKey, null);
  assert.equal(await react(first, 1, resumed.reactionKey), false);
  assert.ok((await toggle(owner, true)).error);
  t.diagnostic('600 reactions across 50 clients. Local p95: ' + percentile95(batches.map(b => b.ms)) + ' ms.');
});
