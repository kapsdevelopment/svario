import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import {
  advanceLiveSurvey,
  getLiveSurveyHost,
  getLiveSurveyModeration,
  getLiveSurveyStatus,
  listLiveSurveySessions,
  moderateLiveSurveyText,
  sendLiveSurveyReactions,
  setLiveSurveyReactions,
  setLiveSurveyWordCloudMode,
  startLiveSurvey,
  submitLiveSurveyVote,
} from '../../data/live/liveSurveyRepository';
import { maxReactionBatch, type LiveReaction } from '../../domain/live/liveReactions';
import type { LiveSurveyAnswer, LiveSurveyHostState } from '../../domain/live/liveSurvey';
import type { WordCloudMode } from '../../domain/surveys/survey';
import { useAuth } from '../auth/AuthProvider';
import { surveyEditorQueryKey } from '../surveys/useSurveyEditor';
import { surveyResultsQueryKey } from '../surveys/useSurveyResults';
import { surveyListQueryKey } from '../surveys/useSurveyList';

const pollInterval = 2000;
const hostKey = (sessionId: string, accountId: string | undefined) =>
  ['live', 'host', sessionId, accountId] as const;
const sessionsKey = (surveyId: string, accountId: string | undefined) =>
  ['live', 'sessions', surveyId, accountId] as const;
const participantKey = (sessionId: string, voterKey: string) =>
  ['live', 'participant', sessionId, voterKey] as const;

export function useLiveSurveySessions(surveyId: string, watchForRoom: boolean, enabled = true) {
  const { account } = useAuth();
  return useQuery({
    queryKey: sessionsKey(surveyId, account?.id),
    enabled,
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
      void client.invalidateQueries({ queryKey: surveyResultsQueryKey(surveyId) });
      void client.invalidateQueries({ queryKey: surveyListQueryKey });
    },
  });
}

export function useLiveSurveyHost(sessionId: string) {
  const { account } = useAuth();
  return useQuery({
    queryKey: hostKey(sessionId, account?.id),
    enabled: Boolean(sessionId),
    queryFn: () => getLiveSurveyHost(sessionId),
    refetchInterval: (query) => {
      const session = query.state.data;
      if (session === null || session?.status === 'closed') return false;
      return session?.status === 'question' && session.reactionKey ? 850 : pollInterval;
    },
  });
}

export function useSetLiveSurveyReactions(sessionId: string) {
  return useHostSetting(sessionId, (enabled: boolean) => setLiveSurveyReactions(sessionId, enabled));
}

export function useSetLiveSurveyWordCloudMode(sessionId: string) {
  return useHostSetting(sessionId, ({ step, mode }: { step: number; mode: WordCloudMode }) =>
    setLiveSurveyWordCloudMode(sessionId, step, mode),
  );
}

function useHostSetting<T>(sessionId: string, mutationFn: (input: T) => Promise<LiveSurveyHostState>) {
  const { account } = useAuth();
  const client = useQueryClient();
  const queryKey = hostKey(sessionId, account?.id);
  return useMutation({
    mutationFn,
    onSuccess: async (session) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, session);
    },
    onError: () => { void client.invalidateQueries({ queryKey }); },
  });
}

// No mutation retries or offline replay: a reaction belongs to this slide only.
export function useLiveReactionSender(sessionId: string, step: number, voterKey: string, reactionKey: string) {
  const [failed, setFailed] = useState(false);
  const enqueue = useRef<(reaction: LiveReaction) => void>(() => {});
  useEffect(() => {
    const pending: LiveReaction[] = [];
    let timer: number | undefined;
    let disposed = false;
    let nextSend = 0;
    function schedule() {
      if (disposed || timer !== undefined || !pending.length) return;
      // Keep at most one request in flight, even on a slow mobile connection.
      timer = window.setTimeout(async () => {
        nextSend = Date.now() + 950;
        const sent = await sendLiveSurveyReactions(sessionId, step, voterKey, reactionKey, pending.splice(0))
          .catch(() => false);
        if (!disposed) setFailed(!sent);
        timer = undefined;
        schedule();
      }, Math.max(100, nextSend - Date.now()));
    }
    enqueue.current = (reaction) => {
      if (pending.length === maxReactionBatch) pending.shift();
      pending.push(reaction);
      schedule();
    };
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [sessionId, step, voterKey, reactionKey]);
  return { send: (reaction: LiveReaction) => enqueue.current(reaction), failed };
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
      if (session.status === 'closed' || session.step === 0) {
        void client.invalidateQueries({ queryKey: surveyListQueryKey });
      }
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
