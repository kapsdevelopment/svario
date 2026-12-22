import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { surveyEditorQueryKey, useSurveyEditor } from '../../src/application/surveys/useSurveyEditor';
import { surveyResultsQueryKey, useSurveyResults } from '../../src/application/surveys/useSurveyResults';

const { from, maybeSingle } = vi.hoisted(() => {
  const maybeSingle = vi.fn();
  const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }));
  return { from, maybeSingle };
});
vi.mock('../../src/data/supabase/client', () => ({ supabase: { from }, publicSupabase: null }));

afterEach(cleanup);

it.each([
  ['a row hidden by RLS', null],
  ['a permission denial', { code: '42501' }],
] as const)('replaces cached content after %s without fetching answers', async (_, error) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const editorKey = surveyEditorQueryKey('survey');
  const resultsKey = surveyResultsQueryKey('survey');
  client.setQueryData(editorKey, { title: 'Private draft' });
  client.setQueryData(resultsKey, { responses: ['private'] });
  maybeSingle.mockResolvedValue({ data: null, error });

  const { result } = renderHook(() => ({
    editor: useSurveyEditor('survey').data,
    results: useSurveyResults('survey').data,
  }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current).toEqual({ editor: null, results: null }));
  expect(client.getQueryData(editorKey)).toBeNull();
  expect(client.getQueryData(resultsKey)).toBeNull();
  expect(from.mock.calls).toEqual([['surveys'], ['surveys']]);
});
