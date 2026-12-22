import { useMutation, useQueryClient } from '@tanstack/react-query';

import { renewSurveyLink } from '../../data/surveys/surveyRepository';
import type { SurveyEditor } from '../../domain/surveys/survey';
import { respondentBrandingQueryKey } from '../workspaces/useRespondentBranding';
import { publishedSurveyQueryKey } from './usePublishedSurvey';
import { surveyEditorQueryKey } from './useSurveyEditor';
import { surveyListQueryKey } from './useSurveyList';
import { surveyResultsQueryKey } from './useSurveyResults';

export function useRenewSurveyLink(surveyId: string) {
  const client = useQueryClient();
  const editorKey = surveyEditorQueryKey(surveyId);

  return useMutation({
    mutationFn: (expectedSlug: string) => renewSurveyLink(surveyId, expectedSlug),
    onSuccess: async (slug, previousSlug) => {
      await client.cancelQueries({ queryKey: editorKey });
      client.setQueryData<SurveyEditor | null>(editorKey, (editor) =>
        editor && editor.slug === previousSlug ? { ...editor, slug } : editor,
      );
      client.removeQueries({ queryKey: publishedSurveyQueryKey(previousSlug) });
      client.removeQueries({ queryKey: [...respondentBrandingQueryKey, previousSlug] });
    },
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: editorKey }),
      client.invalidateQueries({ queryKey: surveyListQueryKey }),
      client.invalidateQueries({ queryKey: surveyResultsQueryKey(surveyId) }),
    ]),
  });
}
