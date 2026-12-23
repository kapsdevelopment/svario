import { AuthWeakPasswordError } from '@supabase/supabase-js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AuthProvider } from '../../src/application/auth/AuthProvider';
import { LoginPage } from '../../src/presentation/admin/auth/LoginPage';
import { PasswordNotice } from '../../src/presentation/admin/auth/PasswordNotice';
import { ProfilePage } from '../../src/presentation/admin/profile/ProfilePage';

const { auth, subscribe } = vi.hoisted(() => ({
  auth: { signInWithPassword: vi.fn(), updateUser: vi.fn() },
  subscribe: vi.fn().mockReturnValue(() => {}),
}));
vi.mock('../../src/data/supabase/client', () => ({ supabase: { auth }, publicSupabase: null }));
vi.mock('../../src/data/auth/authRepository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/auth/authRepository')>(),
  getCurrentSession: async () => null,
  subscribeToAuthChanges: subscribe,
  bootstrapDomainAccount: async (user: { id: string }) => ({ id: 'account-' + user.id, status: 'active' }),
}));
vi.mock('../../src/application/profiles/useMyProfile', () => ({
  useMyProfile: () => ({}), useUpdateMyProfile: () => ({}),
}));
vi.mock('../../src/application/workspaces/useWorkspaces', () => ({ useWorkspaces: () => ({ data: [] }) }));
vi.mock('../../src/application/workspaces/useWorkspaceBrandingAdmin', () => ({ useSvarioAdminAccess: () => ({}) }));

beforeEach(() => {
  subscribe.mockClear();
  auth.signInWithPassword.mockReset();
  auth.updateUser.mockReset();
});
afterEach(cleanup);

async function login(password: string, reasons?: string[]) {
  const user = userEvent.setup();
  const session = { user: { id: 'fixture-a' } };
  auth.signInWithPassword.mockImplementation(async () => {
    subscribe.mock.calls[0][0]('SIGNED_IN', session);
    return { data: { session, user: session.user, weakPassword: reasons ? { reasons } : undefined }, error: null };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/dashboard" element={<><h1>Oversikt</h1><PasswordNotice /></>} />
            <Route path="/profile" element={<><PasswordNotice /><ProfilePage /></>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.type(screen.getByLabelText('Passord'), password);
  await user.click(screen.getByRole('button', { name: 'Logg inn' }));
  await screen.findByRole('heading', { name: 'Oversikt' });
  return { user, session, notify: subscribe.mock.calls[0][0] };
}

it('allows short legacy passwords even when Auth omits the warning and offers a dismissible reminder', async () => {
  const { user } = await login(' furu ');
  expect(screen.getByRole('status').textContent).toContain('minst 15 tegn');
  await user.click(screen.getByRole('button', { name: 'Senere' }));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Oversikt' })).toBeTruthy();
});

it('gives a leak warning priority, keeps it on refresh, and clears it before another user takes over', async () => {
  const { session, notify } = await login('kortest', ['length', 'pwned']);
  expect(screen.getByRole('alert').textContent).toContain('kjent datalekkasje');
  await act(async () => notify('TOKEN_REFRESHED', session));
  expect(screen.getByRole('alert').textContent).toContain('Bytt passord nå');
  await act(async () => notify('SIGNED_IN', { user: { id: 'fixture-b' } }));
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => notify('SIGNED_IN', session));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not warn after a successful sign-in with a compliant password', async () => {
  await login('et langt passord');
  expect(screen.queryByRole('link', { name: 'Oppdater passord' })).toBeNull();
});

it('focuses password change, rejects short and leaked choices and clears the notice only after success', async () => {
  const { user } = await login('a longer test password', ['pwned']);
  await user.click(screen.getByRole('link', { name: 'Oppdater passord' }));
  const field = await screen.findByLabelText('Nytt passord');
  expect(document.activeElement).toBe(field);
  const repeat = screen.getByLabelText('Gjenta nytt passord');
  const submit = screen.getByRole('button', { name: 'Oppdater passord' });
  function fill(value: string) {
    fireEvent.change(field, { target: { value } });
    fireEvent.change(repeat, { target: { value } });
  }
  fill('kort');
  fireEvent.submit(submit.closest('form')!);
  expect(screen.getByText('Passordet må være minst 15 tegn.')).toBeTruthy();
  expect(auth.updateUser).not.toHaveBeenCalled();
  auth.updateUser.mockResolvedValueOnce({ error: new AuthWeakPasswordError('Weak password', 422, ['pwned']) });
  fill('another test password');
  await user.click(submit);
  await screen.findByText(/Dette passordet er funnet/);
  expect(screen.getByText('Bytt passord nå')).toBeTruthy();
  auth.updateUser.mockResolvedValueOnce({ error: null });
  fill(' sol og regnet ');
  await user.click(submit);
  await screen.findByText('Passordet er oppdatert.');
  expect(auth.updateUser).toHaveBeenLastCalledWith({ password: ' sol og regnet ' });
  expect(screen.queryByText('Bytt passord nå')).toBeNull();
});
