import type { LiveReaction } from '../../domain/live/liveReactions';
import type {
  LiveSurveyAnswer,
  LiveSurveyHostState,
  LiveSurveyModeration,
  LiveSurveyParticipantState,
  LiveSurveySummary,
} from '../../domain/live/liveSurvey';
import type { WordCloudMode } from '../../domain/surveys/survey';
import { publicSupabase, supabase } from '../supabase/client';

function getClient(publicAccess = false) {
  const client = publicAccess ? publicSupabase : supabase;
  if (!client) {
    throw new Error('Supabase er ikke konfigurert.');
  }
  return client;
}

export async function startLiveSurvey(surveyId: string, moderateText: boolean) {
  const { data, error } = await getClient().rpc('start_live_survey', {
    p_survey_id: surveyId,
    p_moderate_text: moderateText,
  });
  if (error) throw error;
  return data;
}

export async function latestLiveSurveySessions(surveyIds: string[]) {
  if (surveyIds.length === 0) return [];
  const { data, error } = await getClient().rpc('latest_live_survey_sessions', { p_survey_ids: surveyIds });
  if (error) throw error;
  return data as unknown as LiveSurveySummary[];
}

export async function listLiveSurveySessions(surveyId: string) {
  const { data, error } = await getClient().rpc('list_live_survey_sessions', { p_survey_id: surveyId });
  if (error) throw error;
  return data as unknown as LiveSurveySummary[];
}

export async function getLiveSurveyHost(sessionId: string) {
  const { data, error } = await getClient().rpc('get_live_survey_host', { p_session_id: sessionId });
  if (error) throw error;
  return data as unknown as LiveSurveyHostState | null;
}

export async function setLiveSurveyWordCloudMode(sessionId: string, step: number, mode: WordCloudMode) {
  const { data, error } = await getClient().rpc('set_live_survey_word_cloud_mode', {
    p_session_id: sessionId, p_step: step, p_mode: mode,
  });
  if (error) throw error;
  return data as unknown as LiveSurveyHostState;
}

export async function setLiveSurveyReactions(sessionId: string, enabled: boolean) {
  const { data, error } = await getClient().rpc('set_live_survey_reactions', {
    p_session_id: sessionId, p_enabled: enabled,
  });
  if (error) throw error;
  return data as unknown as LiveSurveyHostState;
}

export async function sendLiveSurveyReactions(
  sessionId: string, step: number, voterKey: string, reactionKey: string, reactions: LiveReaction[],
) {
  const { data, error } = await getClient(true).rpc('send_live_survey_reactions', {
    p_session_id: sessionId, p_step: step, p_voter_key: voterKey,
    p_reaction_key: reactionKey, p_reactions: reactions,
  });
  if (error) throw error;
  return data;
}

export async function advanceLiveSurvey(sessionId: string, step: number, finish: boolean, discardPending: boolean) {
  const { data, error } = await getClient().rpc('advance_live_survey', {
    p_session_id: sessionId,
    p_step: step,
    p_finish: finish,
    p_discard_pending: discardPending,
  });
  if (error) throw error;
  return data as unknown as LiveSurveyHostState;
}

export async function getLiveSurveyStatus(sessionId: string, voterKey: string) {
  const { data, error } = await getClient(true).rpc('get_live_survey_status', {
    p_session_id: sessionId,
    p_voter_key: voterKey,
  });
  if (error) throw error;
  return data as unknown as LiveSurveyParticipantState | null;
}

export async function submitLiveSurveyVote(
  sessionId: string,
  voterKey: string,
  step: number,
  questionId: string,
  answer: LiveSurveyAnswer,
) {
  const params = {
    p_session_id: sessionId,
    p_voter_key: voterKey,
    p_step: step,
    p_question_id: questionId,
  };
  if ('text' in answer) {
    const { error } = await getClient(true).rpc('submit_live_survey_text', { ...params, p_text: answer.text });
    if (error) throw error;
    return null;
  }
  const { data, error } = await getClient(true).rpc('submit_live_survey_vote', {
    ...params, p_option_id: answer.optionId,
  });
  if (error) throw error;
  return data;
}

export async function getLiveSurveyModeration(sessionId: string) {
  const { data, error } = await getClient().rpc('get_live_survey_moderation', { p_session_id: sessionId });
  if (error) throw error;
  return data as unknown as LiveSurveyModeration | null;
}

export async function moderateLiveSurveyText(sessionId: string, step: number, answerId: string, approve: boolean) {
  const { error } = await getClient().rpc('moderate_live_survey_text', {
    p_session_id: sessionId, p_step: step, p_answer_id: answerId, p_approve: approve,
  });
  if (error) throw error;
}
