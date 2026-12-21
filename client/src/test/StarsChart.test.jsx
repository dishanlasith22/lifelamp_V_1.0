import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Charts } from '../pages/MyStars.jsx';
import { renderWithProviders } from './renderApp.jsx';

const GRAHAS = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn', 'rahu', 'ketu'];
const chart = {
  lagna: { rashi: 1 },
  vargas: { d9Lagna: 2, d10Lagna: 3 },
  grahas: Object.fromEntries(
    GRAHAS.map((g, i) => [g, { rashi: (i % 12) + 1, navamsa: 1, dasamsa: 1, retro: false }]),
  ),
};

describe('My Stars birth chart', () => {
  it('is folded away until tapped, then slides down; a second tap folds it up', async () => {
    renderWithProviders(<Charts chart={chart} />);
    const toggle = screen.getByRole('button', { name: /Birth chart/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('stars-charts')).toHaveAttribute('inert');

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('stars-charts')).not.toHaveAttribute('inert');
    expect(screen.getByRole('tab', { name: 'Rashi chart (D1)' })).toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
