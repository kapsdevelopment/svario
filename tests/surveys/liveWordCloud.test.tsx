import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { buildFreeTextWordCloud, buildLiveWordCloud, liveAnswerWords, wordCloudLines } from '../../src/application/surveys/buildFreeTextWordCloud';
import { getLiveSurveyResults } from '../../src/domain/live/liveSurvey';
import { LiveSurveyParticipantPage } from '../../src/presentation/public/live/LiveSurveyParticipantPage';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../src/data/supabase/client', () => ({ publicSupabase: { rpc }, supabase: null }));

const question = {
  type: 'free_text', id: 'question', prompt: 'Hva tar du med deg?', description: null,
  options: [], chartType: 'bar', colorMode: 'muted',
} as const;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each([buildFreeTextWordCloud, buildLiveWordCloud])('groups whole responses by default and can split the same responses', (build) => {
  const answers = ['mamma', 'pappa', 'mamma og pappa'].map((text, i) => ({
    text, answerId: String(i), responseId: String(i), submittedAt: '', respondentLabel: null,
  }));
  expect(build(answers).map(({ word, count }) => [word, count])).toEqual([
    ['mamma', 1], ['mamma og pappa', 1], ['pappa', 1],
  ]);
  expect(build(answers, 'words').map(({ word, count }) => [word, count])).toEqual([
    ['mamma', 2], ['pappa', 2],
  ]);
  const equivalent = { ...answers[2], text: '  MAMMA   og\n pappa  ' };
  expect(build([...answers, equivalent])[0]).toMatchObject({ word: 'mamma og pappa', count: 2 });
  expect(equivalent.text).toBe('  MAMMA   og\n pappa  ');
});

it('keeps short phrases and wraps long answers only after counting', () => {
  const text = 'Æ'.repeat(140);
  expect(wordCloudLines(text, 14).map((line) => line.text).join('')).toBe(text);
  expect(buildLiveWordCloud([{ text: 'Ja' }, { text: 'ja' }, { text: 'Og' }, { text: '  ' }])
    .map(({ word, count }) => [word, count])).toEqual([['Ja', 2], ['Og', 1]]);
  const prefix = 'langt svar '.repeat(30);
  expect(buildLiveWordCloud([{ text: prefix + 'a' }, { text: prefix + 'b' }])).toHaveLength(2);
});

it('counts each word once per answer and handles Norwegian text, punctuation and short terms', () => {
  const items = buildLiveWordCloud([
    { text: 'Åpenhet, ÅPENHET og tillit!' },
    { text: 'Tillit til KI' },
    { text: 'Ja' },
  ], 'words');
  expect(items.map(({ word, count }) => [word, count])).toEqual([
    ['tillit', 2], ['ja', 1], ['ki', 1], ['åpenhet', 1],
  ]);
  expect(items[0].weight).toBeGreaterThan(items[1].weight);
  expect(liveAnswerWords('og det er 123…').size).toBe(0);
  expect(buildLiveWordCloud(Array.from({ length: 50 }, (_, i) => ({ text: 'ord' + i })))).toHaveLength(36);
});

it('counts only visible contributions, regardless of pending answers and number of words', () => {
  expect(getLiveSurveyResults({
    step: 1, question: { ...question, options: [] }, counts: {}, pendingCount: 5,
    texts: [{ text: 'Samhold og læring' }],
  }).total).toBe(1);
});

it.each([true, false])('preserves an unsent answer across polls and explains moderation mode %s', async (moderateText) => {
  const sessionId = '12345678-1234-1234-1234-123456789abc';
  const state = {
    title: 'Test', question, questionCount: 2, step: 0, status: 'question',
    selectedOptionId: null, textSubmitted: false, privacy: {}, moderateText, reactionKey: 'enabled',
  };
  rpc.mockImplementation(async (name) => ({
    data: name === 'get_live_survey_status' ? { ...state } : true, error: null,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/' + sessionId]}>
        <Routes><Route path="/:sessionId" element={<LiveSurveyParticipantPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const field = await screen.findByRole('textbox', { name: question.prompt }) as HTMLTextAreaElement;
  expect(screen.queryByRole('region', { name: 'Reaksjoner' })).toBeNull();
  const send = screen.getByRole('button', { name: 'Send svar' }) as HTMLButtonElement;
  expect(screen.getByText(moderateText ? /Verten godkjenner/ : /vises direkte/)).toBeTruthy();
  expect(field.maxLength).toBe(140);
  await user.type(field, '   ');
  expect(send.disabled).toBe(true);
  await user.type(field, 'Glede');
  await client.refetchQueries();
  expect(field.value).toBe('   Glede');
  await user.click(send);
  await screen.findByText('Svar registrert');
  expect(rpc).toHaveBeenCalledWith('submit_live_survey_text', expect.objectContaining({
    p_text: 'Glede', p_question_id: question.id, p_step: 0, p_session_id: sessionId,
  }));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('region', { name: 'Reaksjoner' })).toBeTruthy();
  state.step = 1;
  await client.refetchQueries();
  await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''));
  expect(screen.queryByRole('region', { name: 'Reaksjoner' })).toBeNull();
});
