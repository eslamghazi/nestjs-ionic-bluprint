import { render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import '../i18n';
import Landing, { useLanding } from './Landing';

it('exposes the content, with no links, only the language and theme switches', () => {
  const { result } = renderHook(() => useLanding());
  expect(result.current.features.length).toBeGreaterThan(5);
  expect(result.current.quickStart.join('\n')).toMatch(/npm run db:migrate/);
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  );
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  expect(screen.getAllByRole('button')).toHaveLength(2); // language and theme only
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByTestId('site-footer')).toBeTruthy();
});
