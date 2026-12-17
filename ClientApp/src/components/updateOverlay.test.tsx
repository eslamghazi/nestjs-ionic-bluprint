import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import '../i18n';

it('shows the updating screen, with no way to dismiss it, only while updating', async () => {
  vi.resetModules();
  vi.doMock('../pwa', () => ({ useAppUpdating: () => true }));
  const { UpdateOverlay } = await import('./UpdateOverlay');
  render(<UpdateOverlay />);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it('renders nothing when no update is running', async () => {
  vi.resetModules();
  vi.doMock('../pwa', () => ({ useAppUpdating: () => false }));
  const { UpdateOverlay } = await import('./UpdateOverlay');
  const { container } = render(<UpdateOverlay />);
  expect(container.firstChild).toBeNull();
});
