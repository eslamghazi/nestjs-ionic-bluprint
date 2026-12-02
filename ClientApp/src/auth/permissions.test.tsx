import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RequirePermission } from './permissions';

const me = vi.hoisted(() => ({ value: { isPending: false, data: { permissions: ['page.dashboard'] } } as { isPending: boolean; data?: { permissions: string[] } } }));
vi.mock('../api/generated', () => ({ useUsersControllerMe: () => me.value }));
vi.mock('../pages/ErrorPages', () => ({ ForbiddenPage: () => <p>forbidden</p> }));
vi.mock('@ionic/react', () => ({ IonSpinner: () => <p>loading</p> }));

describe('RequirePermission', () => {
  it('shows the page when the permission is held, 403 when not, and waits for /users/me', () => {
    const { rerender } = render(<RequirePermission permission="page.dashboard"><p>secret</p></RequirePermission>);
    expect(screen.getByText('secret')).toBeTruthy();

    rerender(<RequirePermission permission="page.users"><p>secret</p></RequirePermission>);
    expect(screen.getByText('forbidden')).toBeTruthy();

    me.value = { isPending: true };
    rerender(<RequirePermission permission="page.users"><p>secret</p></RequirePermission>);
    expect(screen.getByText('loading')).toBeTruthy();
  });
});
