import { useQuery } from '@tanstack/react-query';

import { latestLiveSurveySessions } from '../../data/live/liveSurveyRepository';
import { listMySurveys } from '../../data/surveys/surveyRepository';
import type { SurveySummary } from '../../domain/surveys/survey';
import { useWorkspaceScope } from '../workspaces/WorkspaceScopeProvider';

export const surveyListQueryKey = ['surveys', 'mine'] as const;

export function useSurveyList() {
  const { workspaceId } = useWorkspaceScope();

  return useQuery({
    queryKey: [...surveyListQueryKey, workspaceId ?? 'personal'],
    queryFn: async (): Promise<SurveySummary[]> => {
      const surveys = await listMySurveys({ workspaceId });
      const ids = surveys.filter((s) => s.liveOnly && s.status !== 'draft').map((s) => s.id);
      const sessions = await latestLiveSurveySessions(ids);
      const bySurvey = new Map(sessions.map((session) => [session.surveyId, session]));
      return surveys.map((survey) => ({ ...survey, latestSession: bySurvey.get(survey.id) }));
    },
    refetchInterval: (query) => query.state.data?.some((survey) => survey.status === 'published')
      ? 30000 : false,
  });
}
