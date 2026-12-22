import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SurveyEditor, SurveyEditorQuestion } from '../../src/domain/surveys/survey';
import { SurveyEditorPage } from '../../src/presentation/admin/surveys/SurveyEditorPage';

const { rpc, getEditor, addQuestion } = vi.hoisted(() => ({
  rpc: vi.fn(), getEditor: vi.fn(), addQuestion: vi.fn(),
}));
vi.mock('../../src/data/supabase/client', () => ({ supabase: { rpc }, publicSupabase: null }));
vi.mock('../../src/data/surveys/surveyRepository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/surveys/surveyRepository')>(),
  getSurveyEditor: getEditor,
  addSurveyQuestion: addQuestion,
  listSurveyPublicationActions: async () => ({}),
}));
vi.mock('../../src/application/auth/AuthProvider', () => ({
  useAuth: () => ({ account: { id: 'owner' } }),
}));
vi.mock('../../src/application/profiles/useMyProfile', () => ({ useMyProfile: () => ({}) }));
vi.mock('../../src/application/workspaces/useWorkspaces', () => ({ useWorkspaces: () => ({ data: [] }) }));

const question: SurveyEditorQuestion = {
  id: 'question', surveyId: 'survey', sectionId: 'section', type: 'multiple_choice',
  updatedAt: '2026-12-01T12:00:00Z', prompt: 'Hva fungerer?', description: 'Velg svar',
  isRequired: true, allowMultiple: true, scaleMin: null, scaleMax: null, scaleVariant: null, scaleOptOut: null,
  sortOrder: 2, wordCloudMode: 'answers', visualizationType: 'pie', visualizationColorMode: 'muted',
  options: ['Team', 'Rutiner'].map((label, i) => ({
    id: String(i), label, sortOrder: i, questionId: 'question', value: label.toLowerCase(),
  })),
};

function openEditor(
  overrides: Partial<SurveyEditor> = {},
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }),
) {
  const survey: SurveyEditor = {
    id: 'survey', title: 'Test', ownerAccountId: 'owner', status: 'draft', responseCount: 0,
    description: null, slug: 'test', privacySettings: null, responseMode: 'anonymous',
    workspaceId: null, visibility: 'private', liveOnly: false, repeatedFromSurveyId: null,
    startsAt: null, endsAt: null, publishedAt: null, createdAt: '', updatedAt: '',
    sections: [{ id: 'section', surveyId: 'survey', sortOrder: 0, title: 'Arbeid', description: null }],
    questions: [question], ...overrides,
  };
  getEditor.mockResolvedValue(survey);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/survey']}>
        <Routes>
          <Route path="/:surveyId" element={<SurveyEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  localStorage.clear();
});
afterEach(cleanup);

it('keeps retention enabled after receiving answers while allowing a change of period', async () => {
  const user = openEditor({
    status: 'published', responseCount: 2,
    privacySettings: {
      surveyId: 'survey', enabled: true, personalDataExpected: true,
      controllerName: null, controllerContact: null, purpose: null, legalBasis: null,
      legalBasisNote: null, consentText: null, respondentNotice: null, retentionDays: 90,
      retentionAction: 'delete_response', createdAt: '', updatedAt: '',
    },
  });
  await screen.findByText(/Du kan endre lagringstiden, men ikke slå den av/);
  await user.selectOptions(screen.getByLabelText(/Samler du inn personopplysninger/), 'none');
  expect(screen.getByLabelText(/Hvor lenge trenger du svarene/).hasAttribute('disabled')).toBe(false);
});

it('keeps the old link until renewal is confirmed and then displays the replacement', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const slug = 'fagdag-aaaa1111';
  const next = '0123456789abcdef0123456789abcdef';
  const user = openEditor({ status: 'published', slug }, client);
  const oldLink = await screen.findByLabelText('Delbar respondentlenke');
  expect(oldLink.getAttribute('value')).toContain('#/s/' + slug);
  const renew = screen.getByRole('button', { name: 'Generer ny lenke' });
  await user.click(renew);
  expect(screen.getByRole('dialog').textContent).toContain('QR-koder');
  await user.click(screen.getByRole('button', { name: 'Avbryt' }));
  expect(rpc.mock.calls.some(([name]) => name === 'renew_survey_link')).toBe(false);

  client.setQueryData(['surveys', 'published', slug], { id: 'survey' });
  client.setQueryData(['respondentBranding', slug], { displayName: 'Test' });
  rpc.mockImplementation(async (name) => {
    if (name !== 'renew_survey_link') return { data: [], error: null };
    getEditor.mockResolvedValue({ ...client.getQueryData<SurveyEditor>(['surveys','editor','survey']), slug: next });
    return { data: next, error: null };
  });
  await user.click(renew);
  await user.click(within(screen.getByRole('dialog')).getByText('Generer ny lenke'));
  await screen.findByText(/Ny lenke er klar/);
  expect(rpc).toHaveBeenCalledWith('renew_survey_link', { p_survey_id: 'survey', p_expected_slug: slug });
  expect(screen.getByLabelText('Delbar respondentlenke').getAttribute('value')).toContain('#/s/' + next);
  expect(client.getQueryData(['surveys', 'published', slug])).toBeUndefined();
  expect(client.getQueryData(['respondentBranding', slug])).toBeUndefined();
});

it('can retire an old link without reopening a closed survey', async () => {
  const user = openEditor({ status: 'closed', responseCount: 2 });
  await user.click(await screen.findByRole('button', { name: 'Generer ny lenke' }));
  expect(screen.getByRole('dialog').textContent).toContain('også hvis du åpner skjemaet igjen');
  rpc.mockResolvedValueOnce({ data: '0123456789abcdef0123456789abcdef', error: null });
  await user.click(within(screen.getByRole('dialog')).getByText('Generer ny lenke'));
  await screen.findByText(/Du kan dele den nye lenken når du åpner skjemaet igjen/);
  expect(screen.queryByLabelText('Delbar respondentlenke')).toBeNull();
});

it('does not offer link renewal to read-only members', async () => {
  openEditor({ status: 'published', ownerAccountId: 'someone-else', workspaceId: 'team', visibility: 'workspace' });
  await screen.findByLabelText('Delbar respondentlenke');
  expect(screen.queryByRole('button', { name: 'Generer ny lenke' })).toBeNull();
});

it('waits for the current room before linking to moderation when returning to the editor', async () => {
  const client = new QueryClient();
  const previous = { id: 'first', status: 'question', moderateText: true };
  client.setQueryData(['live', 'sessions', 'survey', 'owner'], [previous]);
  const refresh = Promise.withResolvers<unknown>();
  rpc.mockReturnValueOnce(refresh.promise);
  openEditor({
    liveOnly: true, status: 'published',
    questions: [{ ...question, type: 'free_text', allowMultiple: false, options: [] }],
  }, client);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('list_live_survey_sessions', { p_survey_id: 'survey' }));
  expect(screen.queryByRole('link', { name: 'Moderer ordsky' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Åpne liveøkt' })).toBeNull();
  refresh.resolve({ data: [{ ...previous, id: 'second', moderateText: false }], error: null });
  const link = await screen.findByRole('link', { name: 'Moderer ordsky' });
  expect(link.getAttribute('href')).toBe('/live/second/moderate');
});

it('shows the question count once under the questions heading', async () => {
  openEditor({ questions: [question, { ...question, id: 'second', prompt: 'Test likert' }] });
  const heading = await screen.findByRole('heading', { name: 'Spørsmål' });
  expect(heading.parentElement?.textContent).toContain('2 spørsmål');
  expect(screen.getAllByText('2 spørsmål')).toHaveLength(1);
});

it('keeps a scale-to-text edit open and explains when the server lacks the save function', async () => {
  const user = openEditor({ questions: [{
    ...question, type: 'likert_scale', prompt: 'Test likert', scaleVariant: 'buttons',
    scaleMin: 1, scaleMax: 5, allowMultiple: false, options: [],
  }] });
  await user.click(await screen.findByRole('button', { name: 'Rediger Test likert' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  await user.selectOptions(edit.getByLabelText('Spørsmålstype'), 'free_text');
  rpc.mockResolvedValueOnce({
    error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' },
  });
  await user.click(edit.getByText('Lagre endringer'));
  expect((await edit.findByRole('alert')).textContent).toContain('Endringene er ikke lagret. Serveren');
  expect(edit.getByDisplayValue('Fritekst')).toBeTruthy();
  await user.click(edit.getByText('Lagre endringer'));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Rediger spørsmål' })).toBeNull());
  expect(rpc).toHaveBeenLastCalledWith('update_survey_question', expect.objectContaining({
    p_type: 'free_text', p_word_cloud_mode: 'answers', p_options: [], p_scale_min: null, p_scale_max: null, p_scale_variant: null,
  }));
});

it.each([false, true])('edits a saved cloud preference on one question (liveOnly=%s)', async (liveOnly) => {
  const user = openEditor({ liveOnly, questions: [{
    ...question, type: 'free_text', wordCloudMode: 'words', allowMultiple: false, options: [],
  }] });
  await user.click(await screen.findByRole('button', { name: 'Rediger Hva fungerer?' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  expect(edit.getByRole('button', { name: 'Enkeltord', pressed: true })).toBeTruthy();
  await user.click(edit.getByRole('button', { name: 'Hele svar' }));
  await user.click(edit.getByText('Lagre endringer'));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('update_survey_question', expect.objectContaining({
    p_question_id: 'question', p_word_cloud_mode: 'answers',
  })));
});

it('still creates a new question in its selected section and clears the form after saving', async () => {
  const user = openEditor();
  const create = within(await screen.findByRole('form', { name: 'Legg til spørsmål' }));
  await user.type(create.getByLabelText('Spørsmål'), 'Hva savner du?');
  await user.selectOptions(create.getByLabelText('Seksjon'), 'section');
  await user.selectOptions(create.getByLabelText('Spørsmålstype'), 'free_text');
  await user.click(create.getByText('Lagre spørsmål'));
  expect(addQuestion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    surveyId: 'survey', sectionId: 'section', type: 'free_text', prompt: 'Hva savner du?',
    optionLabels: [], scaleVariant: null, wordCloudMode: 'answers',
  }));
  expect((create.getByLabelText('Spørsmål') as HTMLInputElement).value).toBe('');
  expect((create.getByLabelText('Seksjon') as HTMLSelectElement).value).toBe('section');
  expect(rpc).not.toHaveBeenCalled();
});

it('keeps a new question and all alternatives intact on type switches and cancellation', async () => {
  const user = openEditor();
  const create = within(await screen.findByRole('form', { name: 'Legg til spørsmål' }));
  await user.type(create.getByLabelText('Spørsmål'), 'Neste spørsmål');
  await user.click(screen.getByRole('button', { name: 'Rediger Hva fungerer?' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  expect(document.activeElement).toBe(edit.getByLabelText('Spørsmål'));
  const type = edit.getByLabelText('Spørsmålstype');
  await user.type(edit.getByLabelText('Alternativer'), '{enter}Oppfølging');
  await user.selectOptions(type, 'free_text');
  expect(edit.getByRole('status').textContent).toContain('Svaralternativene fjernes');
  await user.selectOptions(type, 'multiple_choice');
  expect(edit.getByDisplayValue('Team Rutiner Oppfølging')).toBeTruthy();
  await user.click(edit.getByText('Avbryt'));
  expect(screen.queryByRole('form', { name: 'Rediger spørsmål' })).toBeNull();
  expect(create.getByDisplayValue('Neste spørsmål')).toBeTruthy();
  expect(screen.getByText('Rutiner')).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  ['free_text', '', null, null, null],
  ['likert_scale', 'Stjerner 1-5', 'stars', 1, 5],
  ['likert_scale', 'NPS 0-10', 'nps', 0, 10],
  ['likert_scale', 'Likert 1-7', 'buttons', 1, 7],
] as const)('updates the original question as %s %s, without stale options', async (type, label, variant, min, max) => {
  const user = openEditor();
  await user.click(await screen.findByRole('button', { name: 'Rediger Hva fungerer?' }));
  const form = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  await user.selectOptions(form.getByLabelText('Spørsmålstype'), type);
  if (label) await user.selectOptions(form.getByLabelText('Hurtigvalg'), label);
  await user.click(form.getByLabelText('Påkrevd'));
  await user.click(form.getByText('Lagre endringer'));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Rediger spørsmål' })).toBeNull());
  expect(rpc).toHaveBeenCalledExactlyOnceWith('update_survey_question', {
    p_question_id: 'question', p_survey_id: 'survey', p_expected_updated_at: question.updatedAt,
    ...(type === 'free_text' ? { p_word_cloud_mode: 'answers' } : {}),
    p_type: type, p_prompt: question.prompt, p_description: question.description,
    p_is_required: false, p_allow_multiple: false, p_options: [],
    p_scale_variant: variant, p_scale_min: min, p_scale_max: max, p_scale_opt_out: null,
  });
  expect(getEditor).toHaveBeenCalledTimes(2);
});

it('defaults the extra option off and allows a single label when creating a rating', async () => {
  const user = openEditor();
  const form = within(await screen.findByRole('form', { name: 'Legg til spørsmål' }));
  expect(form.queryByLabelText('Tillat «Vet ikke»')).toBeNull();
  await user.selectOptions(form.getByLabelText('Spørsmålstype'), 'likert_scale');
  expect(form.queryByLabelText('Svaralternativ uten tallverdi')).toBeNull();
  await user.click(form.getByLabelText('Tillat «Vet ikke»'));
  const choice = form.getByLabelText('Svaralternativ uten tallverdi');
  expect((choice as HTMLSelectElement).value).toBe('dont_know');
  await user.selectOptions(choice, 'Ikke relevant');
  await user.selectOptions(form.getByLabelText('Hurtigvalg'), 'Stjerner 1-5');
  await user.type(form.getByLabelText('Spørsmål'), 'Service?');
  await user.click(form.getByText('Lagre spørsmål'));
  expect(addQuestion).toHaveBeenCalledWith(expect.objectContaining({
    scaleVariant: 'stars', scaleOptOut: 'not_applicable',
  }));
  expect(form.queryByLabelText('Svaralternativ uten tallverdi')).toBeNull();
});

it.each([
  ['rename', 'no_opinion'], ['disable', null], ['change type', null],
] as const)('edits an existing scale option: %s', async (action, expected) => {
  const user = openEditor({ questions: [{
    ...question, type: 'likert_scale', scaleVariant: 'nps', scaleOptOut: 'not_applicable',
    scaleMin: 0, scaleMax: 10, allowMultiple: false, options: [],
  }] });
  await user.click(await screen.findByRole('button', { name: 'Rediger Hva fungerer?' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  const choice = edit.getByLabelText('Svaralternativ uten tallverdi');
  expect((choice as HTMLSelectElement).value).toBe('not_applicable');
  if (action === 'rename') await user.selectOptions(choice, 'Ingen mening');
  if (action === 'disable') await user.click(edit.getByLabelText('Tillat «Ikke relevant»'));
  if (action === 'change type') await user.selectOptions(edit.getByLabelText('Spørsmålstype'), 'free_text');
  await user.click(edit.getByText('Lagre endringer'));
  expect(rpc).toHaveBeenCalledWith('update_survey_question', expect.objectContaining({
    p_scale_opt_out: expected,
  }));
});

it('validates alternatives, retains unsaved edits on failure and supports retry', async () => {
  const user = openEditor({ questions: [{ ...question, type: 'free_text', allowMultiple: false, options: [] }] });
  await user.click(await screen.findByRole('button', { name: 'Rediger Hva fungerer?' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  await user.selectOptions(edit.getByLabelText('Spørsmålstype'), 'multiple_choice');
  const options = edit.getByLabelText('Alternativer');
  const save = edit.getByText('Lagre endringer');
  fireEvent.change(options, { target: { value: 'Ja' } });
  await user.click(save);
  expect((await edit.findByRole('alert')).textContent).toContain('minst to');
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(options, { target: { value: 'Klart\n Ikke ennå ' } });
  await user.click(edit.getByLabelText('Flere valg'));
  rpc.mockResolvedValueOnce({ error: { message: 'Lagring feilet' } });
  await user.click(save);
  expect(await edit.findByText('Lagring feilet')).toBeTruthy();
  await user.click(save);
  expect(rpc).toHaveBeenLastCalledWith('update_survey_question', expect.objectContaining({
    p_options: [{ label: 'Klart', value: 'klart' }, { label: 'Ikke ennå', value: 'ikke-enna' }],
    p_allow_multiple: true, p_scale_variant: null,
  }));
});

it('loads a custom scale, validates it and saves the revised text and bounds', async () => {
  const user = openEditor({ questions: [{
    ...question, type: 'likert_scale', scaleVariant: 'buttons',
    scaleMin: 2, scaleMax: 6, allowMultiple: false, options: [],
  }] });
  await user.click(await screen.findByRole('button', { name: 'Rediger Hva fungerer?' }));
  const edit = within(screen.getByRole('form', { name: 'Rediger spørsmål' }));
  expect(edit.getByDisplayValue('Egendefinert')).toBeTruthy();
  fireEvent.change(edit.getByLabelText('Spørsmål'), { target: { value: ' Vurder trivselen ' } });
  fireEvent.change(edit.getByLabelText('Beskrivelse'), { target: { value: '' } });
  fireEvent.change(edit.getByLabelText('Til'), { target: { value: '2' } });
  await user.click(edit.getByText('Lagre endringer'));
  expect((await edit.findByRole('alert')).textContent).toContain('lavere minimumsverdi');
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(edit.getByLabelText('Til'), { target: { value: '8' } });
  await user.click(edit.getByText('Lagre endringer'));
  expect(rpc).toHaveBeenCalledExactlyOnceWith('update_survey_question', expect.objectContaining({
    p_prompt: 'Vurder trivselen', p_description: null, p_scale_min: 2, p_scale_max: 8,
    p_scale_variant: 'buttons', p_allow_multiple: false, p_options: [],
  }));
});

it.each([
  { status: 'published' }, { status: 'closed' }, { responseCount: 1 }, { ownerAccountId: 'other' },
] as const)('hides edit controls when the survey is locked: %o', async (overrides) => {
  openEditor(overrides);
  await screen.findByText(question.prompt);
  expect(screen.queryByRole('button', { name: 'Rediger Hva fungerer?' })).toBeNull();
});
