import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { formatLikertSummary } from '../../src/application/surveys/exportSurveyResultsShared';
import { getLiveSurveyResults } from '../../src/domain/live/liveSurvey';
import { getScaleStats } from '../../src/domain/surveys/scaleResults';
import type { QuestionScaleVariant, ScaleOptOut } from '../../src/domain/surveys/survey';
import { RespondentPage } from '../../src/presentation/public/respondent/RespondentPage';

const { rpc, published } = vi.hoisted(() => ({ rpc: vi.fn(), published: vi.fn() }));
vi.mock('../../src/data/supabase/client', () => ({ publicSupabase: { rpc }, supabase: null }));
vi.mock('../../src/application/surveys/usePublishedSurvey', () => ({ usePublishedSurvey: published }));
vi.mock('../../src/application/workspaces/useRespondentBranding', () => ({ useRespondentBranding: () => null }));

function openSurvey(variant: QuestionScaleVariant, optOut: ScaleOptOut | null) {
  rpc.mockResolvedValue({ data: 'response', error: null });
  published.mockReturnValue({ data: {
    id: 'survey', slug: 'test', title: 'Test', responseMode: 'anonymous', sections: [],
    questions: [{
      id: 'rating', sectionId: null, type: 'likert_scale', prompt: 'Trivsel?',
      isRequired: true, scaleMin: variant === 'nps' ? 0 : 1, scaleMax: variant === 'nps' ? 10 : 5,
      scaleVariant: variant, scaleOptOut: optOut,
    }],
  } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/test']}>
        <Routes><Route path="/:slug" element={<RespondentPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

afterEach(cleanup);

it.each([
  ['buttons', 'dont_know', 'Vet ikke'],
  ['stars', 'not_applicable', 'Ikke relevant'],
  ['nps', 'no_opinion', 'Ingen mening'],
] as const)('accepts a non-numeric answer for a required %s question', async (variant, key, label) => {
  const user = openSurvey(variant, key);
  const radios = screen.getAllByRole('radio') as HTMLInputElement[];
  const alternative = screen.getByRole('radio', { name: label });
  expect(radios).toHaveLength(variant === 'nps' ? 12 : 6);
  await user.click(radios[0]);
  await user.click(alternative);
  expect(radios[0].checked).toBe(false);
  await user.click(screen.getByText('Send inn'));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('submit_survey_response', expect.objectContaining({
    p_answers: [expect.objectContaining({ questionId: 'rating', scaleOptOut: key, likertValue: null })],
  })));
});

it('clears the extra option when selecting a real NPS zero', async () => {
  const user = openSurvey('nps', 'dont_know');
  await user.click(screen.getByRole('radio', { name: 'Vet ikke' }));
  await user.click(screen.getByRole('radio', { name: '0' }));
  await user.click(screen.getByText('Send inn'));
  await waitFor(() => expect(rpc).toHaveBeenCalledOnce());
  expect(rpc.mock.calls[0][1].p_answers[0]).toEqual({
    questionId: 'rating', likertValue: 0, freeText: null, optionIds: [],
  });
});

it('keeps existing required scales numeric only', async () => {
  const user = openSurvey('buttons', null);
  expect(screen.getAllByRole('radio')).toHaveLength(5);
  await user.click(screen.getByText('Send inn'));
  expect(rpc).not.toHaveBeenCalled();
});

it('includes non-numeric votes in the distribution but not the NPS or mean', () => {
  const { total, scale } = getLiveSurveyResults({
    step: 0, counts: { zero: 1, high: 3, unknown: 6 },
    question: {
      id: 'q', prompt: 'Anbefaling?', description: null, chartType: 'bar', colorMode: 'muted',
      scaleVariant: 'nps', options: [
        { id: 'zero', value: 0, label: '0' }, { id: 'high', value: 10, label: '10' },
        { id: 'unknown', value: 'dont_know', label: 'Vet ikke' },
      ],
    },
  });
  expect(total).toBe(10);
  expect(scale?.average).toBe(7.5);
  expect(scale?.results[2]).toEqual({ value: 'dont_know', count: 6, percentage: 60 });
  expect(getScaleStats(scale!.results)).toMatchObject({ numericCount: 4, detractors: 1, score: 50 });
  expect(formatLikertSummary(scale!.results, scale!.average, 'nps')).toContain('Grunnlag: 4 svar');
});

it('reports no score when everyone opts out', () => {
  const results = [{ value: 'no_opinion' as const, count: 7, percentage: 100 }];
  expect(getScaleStats(results)).toMatchObject({ numericCount: 0, average: null, score: null });
  expect(formatLikertSummary(results, null, 'nps')).toBe('NPS: Ingen tallfestede svar');
});
