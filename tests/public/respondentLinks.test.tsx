import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RespondentPage } from '../../src/presentation/public/respondent/RespondentPage';
import { routes } from '../../src/app/routes';

const { rpc, branding } = vi.hoisted(() => ({
  rpc: vi.fn(),
  branding: vi.fn().mockResolvedValue(null),
}));
vi.mock('../../src/data/supabase/client', () => ({ supabase: null, publicSupabase: { rpc } }));
vi.mock('../../src/data/workspaces/respondentBrandingRepository', () => ({ getRespondentBranding: branding }));

function open(path: string) {
  window.history.replaceState(null, '', path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HashRouter>
        <Routes><Route path="/s/:slug" element={<RespondentPage />} /></Routes>
      </HashRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'submit_survey_response') return { data: 'receipt', error: null };
    if (name !== 'get_published_survey') throw new Error('Unexpected RPC');
    return { error: null, data: {
      id: 'survey', slug: args.p_slug, title: 'Fagdag', status: 'published', response_mode: 'anonymous',
      sections: [{ id: 's', survey_id: 'survey', title: 'Del 1', sort_order: 0 }],
      questions: [{ id: 'q', survey_id: 'survey', section_id: 's', type: 'free_text', prompt: 'Kommentar',
        is_required: true, options: [], visualization_type: 'list', sort_order: 0 }],
      privacy: { enabled: true, consentText: 'Jeg samtykker', legalBasis: 'consent' },
    } };
  });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it.each([
  ['/svario/#/s/medarbeiderundersokelse-a3f291bc', 'medarbeiderundersokelse-a3f291bc'],
  ['/#/s/0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef'],
])('opens and submits the exact link embedded in a QR code at %s', async (path, slug) => {
  expect(path.endsWith('#' + routes.respondent(slug))).toBe(true);
  const user = open(path);
  await user.type(await screen.findByRole('textbox'), 'Hei');
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'Send inn' }));
  await screen.findByText('Takk for svaret');
  expect(rpc).toHaveBeenCalledWith('get_published_survey', { p_slug: slug });
  expect(branding).toHaveBeenCalledWith(slug);
  expect(rpc).toHaveBeenCalledWith('submit_survey_response', expect.objectContaining({
    p_survey_slug: slug, p_privacy_consent_given: true,
    p_answers: [{ questionId: 'q', freeText: 'Hei', likertValue: null, optionIds: [] }],
  }));
});

it('does not display an unavailable token or load its branding', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: null });
  open('/#/s/utlopt-12345678');
  expect((await screen.findByRole('alert')).textContent).toContain('Lenken er ugyldig');
  expect(document.body.textContent).not.toContain('utlopt-12345678');
  expect(branding).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('explains when to retry after too many invalid link attempts', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT429' }, status: 429 });
  open('/#/s/fagdag');
  expect((await screen.findByRole('alert')).textContent).toContain('Prøv igjen om ett minutt');
  expect(branding).not.toHaveBeenCalled();
});

it('shows no receipt when the link was rotated while filling in the form', async () => {
  const user = open('/#/s/gammel-lenke');
  await user.type(await screen.findByRole('textbox'), 'Hei');
  await user.click(screen.getByRole('checkbox'));
  rpc.mockResolvedValueOnce({ data: null, error: null, status: 410 });
  await user.click(screen.getByRole('button', { name: 'Send inn' }));
  expect((await screen.findByRole('alert')).textContent).toContain('ikke lenger gyldig');
  expect(screen.queryByText('Takk for svaret')).toBeNull();
});
