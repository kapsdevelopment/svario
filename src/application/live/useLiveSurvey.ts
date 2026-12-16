import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  advanceLiveSurvey,
  getLiveSurveyHost,
  getLiveSurveyModeration,
  getLiveSurveyStatus,
  listLiveSurveySessions,
  moderateLiveSurveyText,
  startLiveSurvey,
  submitLiveSurveyVote,
} from '../../data/live/liveSurveyRepository';
import type { LiveSurveyAnswer } from '../../domain/live/liveSurvey';
import { useAuth } from '../auth/AuthProvider';
import { surveyEditorQueryKey } from '../surveys/useSurveyEditor';
import { surveyListQueryKey } from '../surveys/useSurveyList';

const pollInterval = 2000;
const hostKey = (sessionId: string, accountId: string | undefined) =>
  ['live', 'host', sessionId, accountId] as const;
const sessionsKey = (surveyId: string, accountId: string | undefined) =>
  ['live', 'sessions', surveyId, accountId] as const;
const participantKey = (sessionId: string, voterKey: string) =>
  ['live', 'participant', sessionId, voterKey] as const;

export function useLiveSurveySessions(surveyId: string, watchForRoom: boolean) {
  const { account } = useAuth();
  return useQuery({
    queryKey: sessionsKey(surveyId, account?.id),
    queryFn: () => listLiveSurveySessions(surveyId),
    // The host may start a new room while the moderator has the editor open.
    refetchInterval: watchForRoom ? 5000 : false,
  });
}

export function useStartLiveSurvey(surveyId: string, prepare?: () => Promise<void>) {
  const { account } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (moderateText: boolean) => {
      await prepare?.();
      return startLiveSurvey(surveyId, moderateText);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: sessionsKey(surveyId, account?.id) });
      void client.invalidateQueries({ queryKey: surveyEditorQueryKey(surveyId) });
      void client.invalidateQueries({ queryKey: surveyListQueryKey });
    },
  });
}

export function useLiveSurveyHost(sessionId: string) {
  const { account } = useAuth();
  return useQuery({
    queryKey: hostKey(sessionId, account?.id),
    queryFn: () => getLiveSurveyHost(sessionId),
    refetchInterval: (query) => {
      const session = query.state.data;
      if (session === null || session?.status === 'closed') return false;
      return pollInterval;
    },
  });
}

export function useAdvanceLiveSurvey(sessionId: string) {
  const { account } = useAuth();
  const client = useQueryClient();
  const queryKey = hostKey(sessionId, account?.id);
  return useMutation({
    mutationFn: ({ step, finish, discardPending }: { step: number; finish: boolean; discardPending: boolean }) =>
      advanceLiveSurvey(sessionId, step, finish, discardPending),
    onSuccess: async (session) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, session);
      void client.invalidateQueries({ queryKey: sessionsKey(session.surveyId, account?.id) });
    },
    onError: () => { void client.invalidateQueries({ queryKey }); },
  });
}

export function useLiveSurveyParticipant(sessionId: string, voterKey: string) {
  return useQuery({
    queryKey: participantKey(sessionId, voterKey),
    queryFn: () => getLiveSurveyStatus(sessionId, voterKey),
    refetchInterval: (query) => {
      const session = query.state.data;
      if (session === null || session?.status === 'closed') return false;
      return pollInterval;
    },
  });
}

export function useSubmitLiveSurveyVote(sessionId: string, voterKey: string, step: number, questionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (answer: LiveSurveyAnswer) => submitLiveSurveyVote(sessionId, voterKey, step, questionId, answer),
    onSettled: () => { void client.invalidateQueries({ queryKey: participantKey(sessionId, voterKey) }); },
  });
}

export function useLiveSurveyModeration(sessionId: string) {
  const { account } = useAuth();
  const client = useQueryClient();
  const queryKey = ['live', 'moderation', sessionId, account?.id];
  const queue = useQuery({
    queryKey,
    queryFn: () => getLiveSurveyModeration(sessionId),
    gcTime: 0,
    refetchInterval: ({ state }) => state.data === null || state.data?.closed ? false : pollInterval,
  });
  const review = useMutation({
    mutationFn: ({ step, answerId, approve }: { step: number; answerId: string; approve: boolean }) =>
      moderateLiveSurveyText(sessionId, step, answerId, approve),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return { queue, review };
}
