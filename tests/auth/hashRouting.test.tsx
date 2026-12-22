import { cleanup, render, waitFor } from '@testing-library/react';
import { RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, expect, it, vi } from 'vitest';

import { router } from '../../src/app/router';
import { routes } from '../../src/app/routes';

vi.mock('../../src/application/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'unauthenticated', bootstrapStatus: 'idle' }),
}));

afterEach(cleanup);
afterAll(() => router.dispose());

it.each([
  [routes.respondent('test-skjema') + '/', { slug: 'test-skjema' }],
  [routes.liveSurveyParticipant('room'), { sessionId: 'room' }],
] as const)('matches a public hash link at %s', async (path, params) => {
  await router.navigate(path);
  expect(window.location.hash).toBe('#' + path);
  expect(router.state.errors).toBeNull();
  expect(router.state.matches.at(-1)?.params).toEqual(params);
});

it('redirects signed-out visitors to login and keeps the selected results round', async () => {
  await router.navigate(routes.roundResults('survey', 'round'));
  render(<RouterProvider router={router} />);
  await waitFor(() => expect(window.location.hash).toBe('#/login'));
  expect(router.state.location.state.from).toMatchObject({
    pathname: '/surveys/survey/results', search: '?session=round',
  });
});
