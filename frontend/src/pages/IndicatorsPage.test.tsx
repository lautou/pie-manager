// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';

import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';

vi.mock('@patternfly/react-core', () => ({ ...pfCoreStubs }));

vi.mock('../components/GrowthInflationSection', () => ({
  default: () => <div data-testid="growth-inflation-content">growth-inflation</div>,
}));
vi.mock('../components/MarketPerformanceSection', () => ({
  default: () => <div data-testid="market-performance-content">market-performance</div>,
}));
vi.mock('../components/SectorPerformanceSection', () => ({
  default: () => <div data-testid="sector-performance-content">sector-performance</div>,
}));
vi.mock('../components/EquityPremiumSection', () => ({
  default: () => <div data-testid="equity-premium-content">equity-premium</div>,
}));
vi.mock('../components/BondPerformanceSection', () => ({
  default: () => <div data-testid="bond-performance-content">bond-performance</div>,
}));

import IndicatorsPage from './IndicatorsPage';

describe('IndicatorsPage', () => {
  it('renders the page title and all tab titles', () => {
    render(<IndicatorsPage />);
    expect(screen.getByText('Indicateurs macro')).toBeInTheDocument();
    expect(screen.getByText('Croissance / Inflation')).toBeInTheDocument();
    expect(screen.getByText('Performance des actions')).toBeInTheDocument();
    expect(screen.getByText("Performance des classes d'actifs")).toBeInTheDocument();
    expect(screen.getByText('Premium action')).toBeInTheDocument();
    expect(screen.getByText('Performance obligataire')).toBeInTheDocument();
  });

  it('mounts only the Croissance/Inflation tab content by default', () => {
    render(<IndicatorsPage />);
    expect(screen.getByTestId('growth-inflation-content')).toBeInTheDocument();
    expect(screen.queryByTestId('market-performance-content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sector-performance-content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('equity-premium-content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bond-performance-content')).not.toBeInTheDocument();
  });

  const ALL_CONTENT = [
    'growth-inflation-content', 'market-performance-content', 'sector-performance-content',
    'equity-premium-content', 'bond-performance-content',
  ];

  it.each([
    ['Performance des actions', 'market-performance-content'],
    ["Performance des classes d'actifs", 'sector-performance-content'],
    ['Premium action', 'equity-premium-content'],
    ['Performance obligataire', 'bond-performance-content'],
  ])('clicking the "%s" tab mounts only its content', async (tab, content) => {
    const user = userEvent.setup({ delay: null });
    render(<IndicatorsPage />);

    await user.click(screen.getByText(tab));

    expect(screen.getByTestId(content)).toBeInTheDocument();
    for (const other of ALL_CONTENT.filter((c) => c !== content)) {
      expect(screen.queryByTestId(other)).not.toBeInTheDocument();
    }
  });

  it('clicking the Croissance / Inflation tab again brings its content back', async () => {
    const user = userEvent.setup({ delay: null });
    render(<IndicatorsPage />);

    await user.click(screen.getByText('Premium action'));
    await user.click(screen.getByText('Croissance / Inflation'));

    expect(screen.getByTestId('growth-inflation-content')).toBeInTheDocument();
    expect(screen.queryByTestId('equity-premium-content')).not.toBeInTheDocument();
  });
});
