import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../i18n';
import MediaViewer from './MediaViewer';

const items = [
  { src: '/a.png', title: 'Cat', description: 'A cat' },
  { src: '/b.mp4', type: 'video' as const, title: 'Clip' },
];

describe('MediaViewer', () => {
  it('shows controls by default and the caption', async () => {
    render(<MediaViewer open items={items} onClose={() => {}} />);
    expect(await screen.findByText('Cat')).toBeTruthy();
    for (const label of [/close|إغلاق/i, /download|تحميل/i, /zoom in|تكبير/i]) expect(screen.getAllByLabelText(label).length).toBeGreaterThan(0);
  });

  it('drops the features switched off', async () => {
    render(<MediaViewer open items={items} onClose={() => {}} features={{ download: false, zoom: false, fullscreen: false, close: false, caption: false }} />);
    await screen.findAllByRole('presentation').catch(() => undefined);
    for (const label of [/close|إغلاق/i, /download|تحميل/i, /zoom in|تكبير/i, /fullscreen|ملء/i]) expect(screen.queryAllByLabelText(label)).toHaveLength(0);
    expect(screen.queryByText('Cat')).toBeNull();
  });
});
