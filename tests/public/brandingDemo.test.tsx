import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DemoPage } from '../../src/presentation/public/demo/DemoPage';
import { LandingPage } from '../../src/presentation/public/landing/LandingPage';

function renderSite(path: string) {
  const router = createMemoryRouter([
    { path: '/', element: <LandingPage /> },
    { path: '/demo', element: <DemoPage /> },
  ], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

const brandingTitle = 'Bruk Svario med bedriftens egen logo';
const scrollIntoView = vi.fn();
beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

it.each(['/', '/demo'])('uses the same branding copy on %s', path => {
  renderSite(path);
  expect(screen.getByRole('heading', { name: brandingTitle })).toBeTruthy();
  expect(screen.getByText('La kundene kjenne dere igjen med én gang de åpner skjemaet. Prøv gjesteundersøkelsen til det fiktive hotellet Lunvik.')).toBeTruthy();
  expect(screen.getByText('Svario er gratis. Profilering er et betalt tillegg.')).toBeTruthy();
});

it('opens the demo from the homepage with the selected example, without keeping it in history', async () => {
  const user = userEvent.setup();
  const router = renderSite('/');
  expect(screen.getByRole('link', { name: 'Prøv et profilert skjema' }).getAttribute('href')).toBe('/demo#profilering');
  await user.click(screen.getByRole('link', { name: /Som forventet – prøv/ }));
  await screen.findByRole('group', { name: 'Visning av skjemaet' });
  const demo = screen.getByRole('region', { name: brandingTitle });
  expect(scrollIntoView.mock.contexts).toContain(demo);
  expect(router.state.location).toMatchObject({ pathname: '/demo', hash: '#profilering', state: null });
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Som forventet' }).checked).toBe(true);
  expect(screen.getByRole('img', { name: 'Lunvik Fjordhotell' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Standard' }));
  expect(screen.queryByRole('img', { name: 'Lunvik Fjordhotell' })).toBeNull();
  expect(screen.queryByText('Levert av Svario')).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Som forventet' }).checked).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Med profil' }));
  expect(screen.getByText('Levert av Svario')).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Som forventet' }).checked).toBe(true);
});

it('validates and resets the demo and explains the interest flow without sending anything', async () => {
  const user = userEvent.setup();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  renderSite('/demo#profilering');
  expect(scrollIntoView.mock.contexts).toContain(screen.getByRole('region', { name: brandingTitle }));
  await user.click(screen.getByRole('button', { name: 'Send inn' }));
  expect(screen.getByRole('alert').textContent).toBe('Velg et svar først.');
  await user.click(screen.getByRole('radio', { name: 'Bedre enn forventet' }));
  expect(screen.queryByRole('alert')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Send inn' }));
  expect(screen.getByRole('status').textContent).toContain('Svaret ble ikke lagret.');
  await user.click(screen.getByRole('button', { name: 'Prøv igjen' }));
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();

  const help = screen.getByRole('button', { name: 'Slik melder dere interesse' });
  expect(help.getAttribute('aria-expanded')).toBe('false');
  await user.click(help);
  expect(screen.getByRole('list', { name: 'Slik melder dere interesse' }).children).toHaveLength(3);
  await user.click(help);
  expect(screen.queryByRole('list', { name: 'Slik melder dere interesse' })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
