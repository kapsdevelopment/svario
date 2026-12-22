import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { AuthProvider, useAuth } from '../../src/application/auth/AuthProvider';
import { surveyResultsQueryKey } from '../../src/application/surveys/useSurveyResults';

const { subscribe, bootstrap } = vi.hoisted(() => ({
  subscribe: vi.fn().mockReturnValue(() => {}),
  bootstrap: vi.fn(),
}));
vi.mock('../../src/data/supabase/client', () => ({ supabase: null, publicSupabase: null }));
vi.mock('../../src/data/auth/authRepository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/auth/authRepository')>(),
  hasAuthClient: () => true,
  getCurrentSession: async () => ({ user: { id: 'login-a' } }),
  subscribeToAuthChanges: subscribe,
  bootstrapDomainAccount: bootstrap,
}));

afterEach(cleanup);

async function signIn() {
  const client = new QueryClient();
  bootstrap.mockResolvedValue({ id: 'account-a', status: 'active' });
  const { result } = renderHook(useAuth, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.isAdminReady).toBe(true));
  const key = surveyResultsQueryKey('survey');
  client.setQueryData(key, { responses: ['private'] });
  return { client, result, key, notify: subscribe.mock.calls[0][0] };
}

it('clears private results on sign-out', async () => {
  const { client, key, notify } = await signIn();
  act(() => notify('SIGNED_OUT', null));
  expect(client.getQueryData(key)).toBeUndefined();
});

it('clears the previous account before showing a new account without a sign-out event', async () => {
  const { client, key, notify, result } = await signIn();
  bootstrap.mockResolvedValue({ id: 'account-b', status: 'active' });
  await act(async () => notify('SIGNED_IN', { user: { id: 'login-b' } }));
  expect(result.current.account?.id).toBe('account-b');
  expect(client.getQueryData(key)).toBeUndefined();
});

it('keeps data on normal token refresh and clears it when that account is blocked', async () => {
  const { client, key, notify, result } = await signIn();
  const session = { user: { id: 'login-a' } };
  await act(async () => notify('TOKEN_REFRESHED', session));
  expect(client.getQueryData(key)).toEqual({ responses: ['private'] });
  bootstrap.mockResolvedValue({ id: 'account-a', status: 'blocked' });
  await act(async () => notify('TOKEN_REFRESHED', session));
  expect(result.current.isAdminReady).toBe(false);
  expect(client.getQueryData(key)).toBeUndefined();
});
