import { render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import '../i18n';
import Landing, { useLanding } from './Landing';

it('exposes the content, with no buttons or links in the page', () => {
  const { result } = renderHook(() => useLanding());
  expect(result.current.features.length).toBeGreaterThan(5);
  expect(result.current.quickStart.join('\n')).toMatch(/npm run db:migrate/);
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  );
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});
