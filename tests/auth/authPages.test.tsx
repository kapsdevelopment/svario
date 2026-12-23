import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthApiError, AuthWeakPasswordError } from '@supabase/supabase-js';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  status: 'unauthenticated', bootstrapStatus: 'idle', isAdminReady: false,
  user: null as null | { id: string }, errorMessage: null,
  signInWithPassword: vi.fn(), signInWithMagicLink: vi.fn(), signUpWithPassword: vi.fn(),
  requestPasswordReset: vi.fn(), updatePassword: vi.fn(), signOut: vi.fn(),
}));
const brand = vi.hoisted(() => ({ name: 'Svario', logoUrl: null, presentationOnly: false, customer: false }));
vi.mock('../../src/application/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('../../src/infrastructure/config/env', () => ({
  appEnv: { authRedirectUrl: 'https://svario.no/' }, hasSupabaseConfig: false,
}));
vi.mock('../../src/infrastructure/config/instanceBrand', () => ({
  instanceBrand: brand, get isCustomerBuild() { return brand.customer; },
}));
vi.mock('../../src/application/instance/useInstanceAdministration', () => ({
  useRegistrationPolicy: () => ({ data: { enabled: true, mode: 'open' } }),
}));

import { CustomerAccountPage } from '../../src/presentation/admin/auth/CustomerAccountPage';
import { LoginPage } from '../../src/presentation/admin/auth/LoginPage';
import { RegisterPage } from '../../src/presentation/admin/auth/RegisterPage';
import { ForgotPasswordPage } from '../../src/presentation/admin/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '../../src/presentation/admin/auth/ResetPasswordPage';

function openPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/dashboard" element={<h1>Dashboard</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.status = 'unauthenticated';
  auth.bootstrapStatus = 'idle';
  auth.isAdminReady = false;
  auth.user = null;
  brand.presentationOnly = false;
  brand.customer = false;
  for (const value of Object.values(auth)) {
    if (vi.isMockFunction(value)) value.mockReset().mockResolvedValue(undefined);
  }
});
afterEach(() => {
  cleanup();
  sessionStorage.removeItem('svario-recovery-user');
});

it.each(['/register', '/reset-password'])('enforces the same character limit for customer builds on %s', async (path) => {
  brand.customer = true;
  const registering = path === '/register';
  if (!registering) {
    auth.status = 'authenticated';
    auth.user = { id: 'local-user' };
    sessionStorage.setItem('svario-recovery-user', auth.user.id);
  }
  render(<MemoryRouter initialEntries={[path]}><CustomerAccountPage /></MemoryRouter>);
  if (registering) {
    fireEvent.change(screen.getByLabelText('E-post'), { target: { value: 'local@example.test' } });
  }
  const password = screen.getByLabelText(registering ? 'Passord' : 'Nytt passord');
  const repeat = screen.getByLabelText(registering ? 'Gjenta passord' : 'Gjenta nytt passord');
  function submit(value: string) {
    for (const field of [password, repeat]) fireEvent.change(field, { target: { value } });
    fireEvent.submit(password.closest('form')!);
  }
  submit('sol og månesky');
  expect((await screen.findByRole('alert')).textContent).toContain('minst 15 tegn');
  expect(auth.signUpWithPassword).not.toHaveBeenCalled();
  expect(auth.updatePassword).not.toHaveBeenCalled();
  submit('sol og månesky ');
  await screen.findByRole('status');
  if (registering) {
    expect(auth.signUpWithPassword).toHaveBeenCalledWith('local@example.test', 'sol og månesky ', 'https://svario.no/');
  } else {
    expect(auth.updatePassword).toHaveBeenCalledWith('sol og månesky ');
  }
});

it('keeps one password field for login and opens a separate registration form', async () => {
  const user = userEvent.setup();
  openPage('/login');
  expect(screen.getAllByLabelText('Passord')).toHaveLength(1);
  expect(screen.queryByLabelText('Gjenta passord')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Opprett konto' }));
  expect(screen.getByLabelText('Gjenta passord')).toBeTruthy();
  expect(auth.signUpWithPassword).not.toHaveBeenCalled();
});

it('submits an existing short password unchanged, including leading and trailing spaces', async () => {
  const user = userEvent.setup();
  openPage('/login');
  const input = screen.getByLabelText('Passord');
  expect(input.hasAttribute('minlength')).toBe(false);
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.type(input, ' furu ');
  await user.click(screen.getByRole('button', { name: 'Logg inn' }));
  expect(auth.signInWithPassword).toHaveBeenCalledExactlyOnceWith('admin@example.test', ' furu ');
});

it('retains passwordless email link sign-in', async () => {
  const user = userEvent.setup();
  openPage('/login');
  await user.click(screen.getByRole('tab', { name: 'E-postlenke' }));
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.click(screen.getByRole('button', { name: 'Send lenke' }));
  expect(auth.signInWithMagicLink).toHaveBeenCalledExactlyOnceWith('admin@example.test', 'https://svario.no/');
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

it('explains a leaked password rejection without displaying the supplied password', async () => {
  const user = userEvent.setup();
  auth.signUpWithPassword.mockRejectedValueOnce(new AuthWeakPasswordError('Weak password', 422, ['pwned']));
  openPage('/register');
  const password = 'long enough to check';
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.type(screen.getByLabelText('Passord'), password);
  await user.type(screen.getByLabelText('Gjenta passord'), password);
  await user.click(screen.getByRole('button', { name: 'Opprett konto' }));
  const message = (await screen.findByRole('alert')).textContent;
  expect(message).toContain('kjent datalekkasje');
  expect(message).not.toContain(password);
  expect(screen.queryByRole('status')).toBeNull();
});

it('blocks mismatched signup passwords and only sends the matching password to Supabase', async () => {
  const user = userEvent.setup();
  openPage('/register');
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.type(screen.getByLabelText('Passord'), 'SecurePassword1');
  await user.type(screen.getByLabelText('Gjenta passord'), 'SecurePassword2');
  await user.click(screen.getByRole('button', { name: 'Opprett konto' }));
  expect(screen.getByRole('alert').textContent).toContain('ikke like');
  expect(auth.signUpWithPassword).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText('Gjenta passord'));
  await user.type(screen.getByLabelText('Gjenta passord'), 'SecurePassword1');
  await user.click(screen.getByRole('button', { name: 'Opprett konto' }));
  expect(auth.signUpWithPassword).toHaveBeenCalledExactlyOnceWith('admin@example.test', 'SecurePassword1', 'https://svario.no/');
  expect(screen.getByRole('status').textContent).toContain('Sjekk e-posten din');
  expect(screen.queryByLabelText('Passord')).toBeNull();
});

it('validates password length even if native browser validation is bypassed', () => {
  openPage('/register');
  fireEvent.change(screen.getByLabelText('Passord'), { target: { value: 'short' } });
  fireEvent.change(screen.getByLabelText('Gjenta passord'), { target: { value: 'short' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Opprett konto' }).closest('form')!);
  expect(screen.getByRole('alert').textContent).toContain('minst 15 tegn');
  expect(auth.signUpWithPassword).not.toHaveBeenCalled();
});

it('opens forgot password from login and sends a neutral confirmation', async () => {
  const user = userEvent.setup();
  openPage('/login');
  await user.click(screen.getByRole('link', { name: 'Glemt passord?' }));
  expect(screen.queryByLabelText('Passord')).toBeNull();
  await user.type(screen.getByLabelText('E-post'), 'unknown@example.test');
  await user.click(screen.getByRole('button', { name: 'Send tilbakestillingslenke' }));
  expect(auth.requestPasswordReset).toHaveBeenCalledExactlyOnceWith('unknown@example.test', 'https://svario.no/?auth=recovery');
  expect(screen.getByRole('status').textContent).toContain('Hvis e-postadressen er registrert');
});

it('shows send failures and allows the request to be retried', async () => {
  const user = userEvent.setup();
  auth.requestPasswordReset.mockRejectedValueOnce(new Error('Email rate limit exceeded'));
  openPage('/forgot-password');
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.click(screen.getByRole('button', { name: 'Send tilbakestillingslenke' }));
  expect(screen.getByRole('alert').textContent).toContain('for mange forsøk');
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Send tilbakestillingslenke' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();
});

it('disables repeated recovery requests while a send is pending', async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  auth.requestPasswordReset.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  openPage('/forgot-password');
  await user.type(screen.getByLabelText('E-post'), 'admin@example.test');
  await user.click(screen.getByRole('button', { name: 'Send tilbakestillingslenke' }));
  expect((screen.getByRole('button', { name: 'Sender...' }) as HTMLButtonElement).disabled).toBe(true);
  expect(auth.requestPasswordReset).toHaveBeenCalledOnce();
  finish();
  await screen.findByRole('status');
});

it.each([
  ['unauthenticated', null, '/reset-password'],
  ['authenticated', { id: 'old-user' }, '/reset-password?error=invalid_link'],
])('does not allow reset with an invalid link or missing session (%s)', async (status, currentUser, path) => {
  const user = userEvent.setup();
  auth.status = status;
  auth.user = currentUser;
  openPage(path);
  expect(screen.getByRole('alert').textContent).toContain('utløpt eller ugyldig');
  expect(screen.queryByLabelText('Nytt passord')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Be om ny lenke' }));
  expect(screen.getByRole('heading', { name: 'Glemt passord' })).toBeTruthy();
  expect(auth.updatePassword).not.toHaveBeenCalled();
});

it('waits for session initialization before deciding that a reset link is invalid', () => {
  auth.status = 'loading';
  openPage('/reset-password');
  expect(screen.getByRole('status').textContent).toBe('Kontrollerer lenken...');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not allow a legacy-length password to be set during recovery', () => {
  auth.status = 'authenticated';
  auth.user = { id: 'recovered-user' };
  openPage('/reset-password');
  for (const label of ['Nytt passord', 'Gjenta nytt passord']) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'a'.repeat(14) } });
  }
  fireEvent.submit(screen.getByRole('button', { name: 'Lagre nytt passord' }).closest('form')!);
  expect(screen.getByRole('alert').textContent).toContain('minst 15 tegn');
  expect(auth.updatePassword).not.toHaveBeenCalled();
});

it('checks both reset passwords and saves only after they match', async () => {
  const user = userEvent.setup();
  auth.status = 'authenticated';
  auth.user = { id: 'recovered-user' };
  // Recovery should work even if account bootstrap is still loading or has failed.
  auth.bootstrapStatus = 'error';
  openPage('/reset-password');
  await user.type(screen.getByLabelText('Nytt passord'), 'a new long password');
  await user.type(screen.getByLabelText('Gjenta nytt passord'), 'a new long passwOrd');
  await user.click(screen.getByRole('button', { name: 'Lagre nytt passord' }));
  expect(auth.updatePassword).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('ikke like');
  await user.clear(screen.getByLabelText('Gjenta nytt passord'));
  await user.type(screen.getByLabelText('Gjenta nytt passord'), 'a new long password');
  await user.click(screen.getByRole('button', { name: 'Lagre nytt passord' }));
  expect(auth.updatePassword).toHaveBeenCalledExactlyOnceWith('a new long password');
  expect(screen.getByRole('status').textContent).toContain('Passordet er oppdatert');
  expect(screen.queryByLabelText('Nytt passord')).toBeNull();
});

it('lets the user continue with an unchanged password without claiming it was updated', async () => {
  const user = userEvent.setup();
  auth.status = 'authenticated';
  auth.user = { id: 'recovered-user' };
  auth.updatePassword.mockRejectedValue(new AuthApiError('New password should be different from the old password.', 422, 'same_password'));
  openPage('/reset-password');
  await user.type(screen.getByLabelText('Nytt passord'), 'old long password');
  await user.type(screen.getByLabelText('Gjenta nytt passord'), 'old long password');
  await user.click(screen.getByRole('button', { name: 'Lagre nytt passord' }));
  expect(auth.updatePassword).toHaveBeenCalledExactlyOnceWith('old long password');
  expect(screen.getByRole('status').textContent).toBe('Dette er allerede passordet ditt. Du kan fortsette å bruke det.');
  expect(screen.getByRole('status').textContent).not.toContain('oppdatert');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Nytt passord')).toBeNull();
  expect(screen.queryByLabelText('Gjenta nytt passord')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Gå til Svario' }));
  expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
});

it.each([
  new AuthApiError('Password is too short.', 422, 'weak_password'),
  new AuthApiError('New password should be different from the old password.', 500, 'unexpected_failure'),
  new Error('New password should be different from the old password.'),
])('keeps other errors actionable rather than treating them as an unchanged password (%s)', async (error) => {
  const user = userEvent.setup();
  auth.status = 'authenticated';
  auth.user = { id: 'recovered-user' };
  auth.updatePassword.mockRejectedValue(error);
  openPage('/reset-password');
  await user.type(screen.getByLabelText('Nytt passord'), 'old long password');
  await user.type(screen.getByLabelText('Gjenta nytt passord'), 'old long password');
  await user.click(screen.getByRole('button', { name: 'Lagre nytt passord' }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Gå til Svario' })).toBeNull();
  expect(screen.getByLabelText('Nytt passord')).toBeTruthy();
});

it('keeps presentation-only customer builds free of auth forms', () => {
  brand.presentationOnly = true;
  openPage('/forgot-password');
  expect(screen.queryByLabelText('E-post')).toBeNull();
  expect(screen.getByText(/Privat Svario-prototype/)).toBeTruthy();
});
