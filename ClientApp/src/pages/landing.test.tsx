import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import '../i18n';
import Landing from './Landing';

it('presents the blueprint with a sign-in link, features and quick start', async () => {
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  );
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/login')).toBe(true);
  expect(screen.getAllByRole('listitem').length).toBeGreaterThan(10);
  expect(screen.getByText(/npm run db:migrate/)).toBeTruthy();
});
