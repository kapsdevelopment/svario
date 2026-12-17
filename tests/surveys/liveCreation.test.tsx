import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { routes } from '../../src/app/routes';
import { DashboardPage } from '../../src/presentation/admin/dashboard/DashboardPage';
import { SurveyCreatePage } from '../../src/presentation/admin/surveys/SurveyCreatePage';
import { SurveyEditorPage } from '../../src/presentation/admin/surveys/SurveyEditorPage';
import { SurveyListPage } from '../../src/presentation/admin/surveys/SurveyListPage';
import { AppShell } from '../../src/presentation/shared/layout/AppShell';

const { rpc, listMySurveys } = vi.hoisted(() => ({
  rpc: vi.fn(),
  listMySurveys: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/data/supabase/client', () => ({ supabase: { rpc }, publicSupabase: null }));
vi.mock('../../src/application/auth/AuthProvider', () => ({ useAuth: () => ({ account: { id: 'owner' } }) }));
vi.mock('../../src/application/profiles/useMyProfile', () => ({ useMyProfile: () => ({}) }));
vi.mock('../../src/application/workspaces/useWorkspaces', () => ({ useWorkspaces: () => ({ data: [] }) }));
vi.mock('../../src/application/workspaces/WorkspaceScopeProvider', () => ({
  useWorkspaceScope: () => ({ scope: { type: 'personal' }, workspaceId: null, workspaces: [], isLoading: false }),
}));
vi.mock('../../src/data/surveys/surveyRepository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/surveys/surveyRepository')>(),
  listMySurveys,
  listSurveyPublicationActions: async () => ({}),
  listSurveyRetentionWarnings: async () => [],
  getSurveyEditor: async () => ({
    id: 'survey', title: 'Fagdag', slug: 'fagdag', ownerAccountId: 'owner', status: 'draft',
    visibility: 'private', responseMode: 'anonymous', liveOnly: true, responseCount: 0,
    questions: [], sections: [], privacySettings: null,
  }),
}));

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path={routes.dashboard} element={<DashboardPage />} />
            <Route path={routes.surveys} element={<SurveyListPage />} />
            <Route path={routes.newSurvey} element={<SurveyCreatePage />} />
            <Route path={routes.newLiveSurvey} element={<SurveyCreatePage />} />
            <Route path="/surveys/:surveyId/edit" element={<SurveyEditorPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  rpc.mockImplementation(async (name) => ({
    data: name === 'create_survey_draft' ? { id: 'survey' } : [], error: null,
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function expectLiveSetup() {
  expect(screen.getByText(/svarer anonymt på mobilen/)).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Hurtigvalg for varighet' })).toBeNull();
  expect(screen.queryByLabelText('Besvarelser')).toBeNull();
  expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
}

it.each([
  [routes.dashboard, 'Lag et skjema eller en liveøkt'],
  [routes.surveys, 'Ingen skjemaer ennå'],
])('pairs each create link on %s with a direct link to the locked live setup', async (path, heading) => {
  const user = open(path);
  await screen.findByRole('heading', { name: heading });
  const links = screen.getAllByRole('link', { name: 'Nytt skjema' });
  expect(links).toHaveLength(3);
  for (const link of links) {
    expect(link.getAttribute('href')).toBe(routes.newSurvey);
    const live = within(link.parentElement!).getByRole('link', { name: 'Liveøkt' });
    expect(live.getAttribute('href')).toBe(routes.newLiveSurvey);
  }
  await user.click(within(screen.getByRole('main').querySelector('header')!).getByRole('link', { name: 'Liveøkt' }));
  expect(screen.getByRole('heading', { name: 'Ny liveøkt' })).toBeTruthy();
  expectLiveSetup();
});

it('keeps the dashboard header independent of surveys and shows the right action on each row', async () => {
  listMySurveys.mockResolvedValueOnce([
    { id: 'draft', title: 'Fagdag', status: 'draft', liveOnly: false },
    { id: 'active', title: 'Kursevaluering', status: 'published', liveOnly: false },
    { id: 'live', title: 'Fra salen', status: 'published', liveOnly: true },
  ]);
  open(routes.dashboard);
  const rows = within(await screen.findByRole('region', { name: 'Siste skjemaer' }));

  const header = within(screen.getByRole('main').querySelector('header')!);
  expect(header.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
  expect(header.getByText('Her har du oversikten du trenger')).toBeTruthy();
  expect(header.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    routes.newSurvey, routes.newLiveSurvey,
  ]);
  expect(header.queryByText(/Fagdag|Kursevaluering|Fra salen/)).toBeNull();

  const href = (name: RegExp) => rows.getByRole('link', { name }).getAttribute('href');
  expect(href(/Fagdag.*Rediger skjema/)).toBe(routes.editSurvey('draft'));
  expect(href(/Kursevaluering.*Se resultater/)).toBe(routes.results('active'));
  expect(href(/Fra salen.*Se resultater/)).toBe(routes.results('live'));
});

it.each([routes.dashboard, routes.surveys])('routes by actual room and response period on %s', async (path) => {
  const base = { updatedAt: '2026-01-01', responseMode: 'anonymous', status: 'published', liveOnly: true };
  listMySurveys.mockResolvedValueOnce([
    { ...base, id: 'stage', title: 'Scenen' },
    { ...base, id: 'lobby', title: 'Ventesalen' },
    { ...base, id: 'empty', title: 'Prøve' },
    { ...base, id: 'closed', title: 'Skimmer', status: 'closed' },
    { ...base, id: 'past', title: 'Kurset', liveOnly: false, endsAt: '2020-12-01' },
    { ...base, id: 'future', title: 'Planen', liveOnly: false, startsAt: '2099-12-01' },
  ]);
  const sessions = ['stage', 'lobby', 'empty', 'closed'].map((surveyId) => ({
    id: 'room-' + surveyId, surveyId, createdAt: '2026-01-01', hasAnswers: surveyId !== 'empty',
    status: surveyId === 'stage' ? 'question' : surveyId === 'lobby' ? 'lobby' : 'closed',
  }));
  rpc.mockImplementation(async (name) => ({
    data: name === 'latest_live_survey_sessions' ? sessions : [], error: null,
  }));
  open(path);
  const main = within(screen.getByRole('main'));
  await main.findByText('Skimmer');
  const href = (name: RegExp) => main.getByRole('link', { name }).getAttribute('href');
  expect(href(/Scenen.*Fortsett liveøkt|Fortsett liveøkt.*Scenen/)).toBe(routes.liveSurveyHost('room-stage'));
  expect(href(/Ventesalen.*Åpne liveøkt|Åpne liveøkt.*Ventesalen/)).toBe(routes.liveSurveyHost('room-lobby'));
  expect(href(/Skimmer.*Se resultater|Se resultater.*Skimmer/)).toBe(routes.results('closed'));
  expect(href(/Kurset.*Se resultater|Se resultater.*Kurset/)).toBe(routes.results('past'));
  expect(href(/Planen.*Rediger skjema|Rediger skjema.*Planen/)).toBe(routes.editSurvey('future'));
  expect(main.getAllByText('Avsluttet')).toHaveLength(3);
  if (path === routes.dashboard) expect(main.getByText('2 åpne nå')).toBeTruthy();
});

it('keeps the shortcut anonymous and unscheduled through saving and adding questions', async () => {
  const user = open(routes.newSurvey);
  await user.selectOptions(screen.getByLabelText('Besvarelser'), 'identified');
  await user.click(screen.getByRole('button', { name: '24 timer' }));
  await user.click(screen.getByRole('link', { name: 'Liveøkt' }));
  expectLiveSetup();
  await user.type(screen.getByLabelText('Tittel'), 'Fagdag');
  await user.click(screen.getByRole('button', { name: 'Lagre og legg til spørsmål' }));
  await screen.findByRole('form', { name: 'Legg til spørsmål' });
  expect(rpc).toHaveBeenCalledWith('create_survey_draft', expect.objectContaining({
    p_title: 'Fagdag', p_live_only: true, p_response_mode: 'anonymous', p_starts_at: null, p_ends_at: null,
    p_workspace_id: null, p_visibility: 'private',
  }));
  expectLiveSetup();
  expect(screen.getByRole('option', { name: 'Fritekst (ordsky)' })).toBeTruthy();
});

it('retains the original duration choices when switching back to a standard survey', async () => {
  const user = open(routes.newLiveSurvey);
  expectLiveSetup();
  await user.click(screen.getByRole('link', { name: 'Nytt skjema' }));
  expect(screen.getByRole('heading', { name: 'Nytt skjema' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Liveøkt' }));
  expect(screen.queryByLabelText('Slutter')).toBeNull();
  await user.click(screen.getByRole('button', { name: '1 uke' }));
  expect((screen.getByLabelText('Slutter') as HTMLInputElement).value).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Lagre utkast' })).toBeTruthy();
});
