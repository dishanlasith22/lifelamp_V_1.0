import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PhotoGrid } from '../components/PhotoGrid.jsx';
import i18n from '../lib/i18n.js';

beforeEach(() => i18n.changeLanguage('en'));

const photos = [
  { provider: 'ai', url: 'https://x.test/a.jpg', alt: 'First' },
  { provider: 'pexels', url: 'https://x.test/b.jpg', alt: 'Second', photographer: 'Ana' },
];

const stageImg = () => screen.getByTestId('photo-stage').querySelector('img');
const pointer = (type, id, x, y) =>
  fireEvent[type](screen.getByTestId('photo-stage'), { pointerId: id, clientX: x, clientY: y });

describe('photo viewer', () => {
  it('opens the tapped photo full screen, moves to the next one and closes', async () => {
    render(<PhotoGrid photos={photos} title="Sun facts" />);
    await userEvent.click(screen.getByRole('button', { name: /Photo 2 of 2/ }));
    expect(screen.getByRole('dialog', { name: 'Sun facts' })).toBeInTheDocument();
    expect(stageImg()).toHaveAttribute('src', 'https://x.test/b.jpg');
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(stageImg()).toHaveAttribute('src', 'https://x.test/a.jpg');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('double tap zooms in and out', () => {
    render(<PhotoGrid photos={photos.slice(0, 1)} title="Sun facts" />);
    fireEvent.click(screen.getByRole('button', { name: /Photo 1 of 1/ }));
    for (const _ of [0, 1]) {
      pointer('pointerDown', 1, 100, 100);
      pointer('pointerUp', 1, 100, 100);
    }
    expect(stageImg().style.transform).toContain('scale(2.5)');
    for (const _ of [0, 1]) {
      pointer('pointerDown', 1, 100, 100);
      pointer('pointerUp', 1, 100, 100);
    }
    expect(stageImg().style.transform).toContain('scale(1)');
  });

  it('pinch zooms', () => {
    render(<PhotoGrid photos={photos.slice(0, 1)} title="Sun facts" />);
    fireEvent.click(screen.getByRole('button', { name: /Photo 1 of 1/ }));
    act(() => {
      pointer('pointerDown', 1, 100, 200);
      pointer('pointerDown', 2, 200, 200);
      pointer('pointerMove', 2, 300, 200); // fingers 100px → 200px apart
    });
    expect(stageImg().style.transform).toContain('scale(2)');
  });

  it('swiping sideways shows the next photo', () => {
    render(<PhotoGrid photos={photos} title="Sun facts" />);
    fireEvent.click(screen.getByRole('button', { name: /Photo 1 of 2/ }));
    pointer('pointerDown', 1, 300, 200);
    pointer('pointerMove', 1, 150, 205);
    pointer('pointerUp', 1, 150, 205);
    expect(stageImg()).toHaveAttribute('src', 'https://x.test/b.jpg');
  });
});
