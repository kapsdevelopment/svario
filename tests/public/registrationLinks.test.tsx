import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';

import { AboutPage } from '../../src/presentation/public/about/AboutPage';
import { DemoPage } from '../../src/presentation/public/demo/DemoPage';
import { LandingPage } from '../../src/presentation/public/landing/LandingPage';

afterEach(cleanup);

it.each([
  { path: '/', Page: LandingPage, count: 1 },
  { path: '/about', Page: AboutPage, count: 1 },
  { path: '/demo', Page: DemoPage, count: 2 },
])('explains free use separately from the registration link on $path', ({ path, Page, count }) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Page />
    </MemoryRouter>,
  );

  const links = screen.getAllByRole('link', { name: 'Kom i gang' });
  const intro = screen.getByRole('heading', { level: 1 }).closest('section');
  expect(intro?.querySelector('h1 + p')?.textContent).toMatch(/\bgratis\b/i);
  expect(links).toHaveLength(count);
  for (const link of links) {
    expect(link.getAttribute('href')).toBe('/register');
  }
  expect(screen.getByRole('link', { name: 'Logg inn' }).getAttribute('href')).toBe('/login');
});
