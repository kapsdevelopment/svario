import { useMutation, useQueryClient } from '@tanstack/react-query';

import { updateSurveyQuestion } from '../../data/surveys/surveyRepository';
import { publishedSurveyQueryKey } from './usePublishedSurvey';
import { surveyEditorQueryKey } from './useSurveyEditor';
import { surveyResultsQueryKey } from './useSurveyResults';

export function useUpdateSurveyQuestion(surveyId: string, slug: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: updateSurveyQuestion,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: surveyEditorQueryKey(surveyId) }),
        queryClient.invalidateQueries({ queryKey: surveyResultsQueryKey(surveyId) }),
        queryClient.invalidateQueries({ queryKey: publishedSurveyQueryKey(slug) }),
      ]);
    },
  });
}
