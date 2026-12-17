import { render } from '@testing-library/react';
import React from 'react';
import { expect, test, vi } from 'vitest';

import App from './App';

// The service-worker module only exists in a real build.
vi.mock('./pwa', () => ({ useAppUpdating: () => false, useUpdateSafePointOnNavigate: () => undefined, useHoldUpdate: () => undefined }));

test('renders without crashing', () => {
  const { baseElement } = render(<App />);
  expect(baseElement).toBeDefined();
});
