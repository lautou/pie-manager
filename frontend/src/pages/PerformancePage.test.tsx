// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PerformancePage: loading, summary cards, time scale, index views, snapshots table and
 * the historical holdings modal.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding } from '../../tests/utils/factories';
import {
  mockUseDailySnapshots, mockUseHoldingsAtDate, mockUseMonthlySnapshots, mockUseTWRR, mockUsePools,
  mockTWRR, mockDailySnapshots, twrr, snapshot, recentDates, series2,
  resetPerformanceMocks, renderPerformance, mockChartRect, indexPlot, patrimoinePlot, zoomOf,
  linePoints, dragBrush, brushOverlay, resetZoomButtons, openSnapshot, legendButton, isLegendHidden,
} from '../../tests/utils/performance-page-mocks';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/performance-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/performance-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/performance-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/performance-page-mocks')).chartsMock());
vi.mock('victory-zoom-container', async () => (await import('../../tests/utils/performance-page-mocks')).zoomContainerMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/performance-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/performance-page-mocks')).queriesMock());

import PerformancePage from './PerformancePage';
import { scaleToDateRange } from './performance/performance.utils';

// For the negative TWRR test: index decreases inside the zoom window (120 → 108) = -10.00 %
const mockTWRRNegative = twrr({
  total: [{ date: '2025-06-01', index: 120 }, { date: '2026-05-18', index: 108 }],
});

const render_ = (daily: unknown = [], twrrData: unknown = mockTWRR) => renderPerformance(PerformancePage, daily, twrrData);

describe('PerformancePage', () => {
  beforeEach(resetPerformanceMocks);
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['daily snapshots', () => mockUseDailySnapshots.mockReturnValue({ data: [], isLoading: true })],
    ['monthly snapshots', () => mockUseMonthlySnapshots.mockReturnValue({ data: [], isLoading: true })],
    ['TWRR', () => mockUseTWRR.mockReturnValue({ data: undefined, isLoading: true })],
    ['pools', () => mockUsePools.mockReturnValue({ data: undefined, isLoading: true })],
  ])('shows only a spinner while the %s load', (_name, setLoading) => {
    mockUseDailySnapshots.mockReturnValue(queryResult([]));
    mockUseTWRR.mockReturnValue(queryResult(undefined));
    setLoading();

    render(<PerformancePage />);
    expect(screen.getByTestId('spinner-xl')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Performance' })).toBeNull();
  });

  it('renders the Valeur patrimoine card with the latest value and its change per period', () => {
    render_(mockDailySnapshots);
    expect(screen.getByRole('heading', { name: 'Performance' })).toBeInTheDocument();
    expect(screen.getByText('Valeur patrimoine')).toBeInTheDocument();
    // Latest snapshot total_eur = 11000
    expect(screen.getByText('11000.00 €', { selector: '.chart-big-value' })).toBeInTheDocument();
    // MAX change = 11000 - 10000
    expect(screen.getAllByText('+1000.00 €').length).toBeGreaterThanOrEqual(1);
  });

  it('renders the TWRR card with its explanation and both period grids', () => {
    render_(mockDailySnapshots);
    expect(screen.getByText('TWRR (Time-Weighted Rate of Return)')).toBeInTheDocument();
    expect(screen.getByText(/Mesure fiable/i)).toBeInTheDocument();
    // Both grids (Valeur patrimoine + TWRR) show the period labels
    expect(screen.getAllByText('1Y', { selector: '.chart-period-label' })).toHaveLength(2);
    expect(screen.getAllByText('MAX', { selector: '.chart-period-label' })).toHaveLength(2);
  });

  it('TWRR period grid shows the 1Y value (index 120→130 = +8.33%)', () => {
    render_();
    expect(screen.getByText('+8.33 %')).toBeInTheDocument();
  });

  it('TWRR period grid shows a negative value', () => {
    // index 120 → 108: 1Y and MAX = (108/120-1)*100 = -10.00%
    render_([], mockTWRRNegative);
    expect(screen.getAllByText('-10.00 %').length).toBeGreaterThanOrEqual(1);
  });

  it('shows "Non disponible" in Valeur patrimoine when there are no daily snapshots', () => {
    render_();
    expect(screen.getByText('Non disponible')).toBeInTheDocument();
    expect(document.querySelector('.chart-big-value')).toBeNull();
  });

  it('lists the daily snapshots in the table', () => {
    render_(mockDailySnapshots);
    const row = screen.getAllByRole('row').find((r) => r.textContent?.includes('2024-01-01'));
    expect(row).toBeInTheDocument();
    expect(within(row!).getByText('10000.00 €')).toBeInTheDocument();
  });

  it('shows "Aucun snapshot disponible." when there is no daily data', () => {
    render_();
    expect(screen.getByText('Aucun snapshot disponible.')).toBeInTheDocument();
  });

  it('the Next pagination button shows the second page of snapshots', async () => {
    // 20 snapshots, 15 per page, newest first: page 2 holds the five oldest
    const manySnapshots = Array.from({ length: 20 }, (_, i) =>
      snapshot(i + 1, `2024-01-${String(i + 1).padStart(2, '0')}`, 10000 + i * 100));
    const user = render_(manySnapshots);

    expect(screen.getByText('2024-01-20')).toBeInTheDocument();
    expect(screen.queryByText('2024-01-01')).toBeNull();
    await user.click(screen.getByText('Next'));
    expect(screen.getByText('2024-01-01')).toBeInTheDocument();
    expect(screen.queryByText('2024-01-20')).toBeNull();
  });

  it.each(['1M', '3M', 'YTD', '5Y', '10Y', 'MAX'])('clicking the %s time scale button selects it', async (scale) => {
    const user = render_(mockDailySnapshots);

    const button = screen.getByRole('button', { name: scale });
    expect(button).not.toHaveClass('chart-period-btn--active');
    await user.click(button);
    expect(button).toHaveClass('chart-period-btn--active');
    expect(screen.getByRole('button', { name: '1Y' })).not.toHaveClass('chart-period-btn--active');
  });

  it.each([
    ['Offensif / Défensif', 'Indice offensif/défensif base 100', 2],
    ['Pools', 'Indice pools base 100', 1],
    ['Positions', 'Indice de performance positions base 100', 1],
  ])('the %s toggle switches the index chart to that view', async (toggle, aria, lines) => {
    const user = render_();
    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-aria', 'Indice de performance base 100');

    await user.click(screen.getByTestId(`toggle-${toggle}`));
    expect(screen.getByTestId(`toggle-${toggle}`)).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('toggle-Total')).toHaveAttribute('data-selected', 'false');
    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-aria', aria);
    expect(linePoints(indexPlot())).toHaveLength(lines);
  });

  it('clicking a strategy legend button shows that strategy alone', async () => {
    const twrrWithData = twrr({
      offensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 105 }],
      defensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 98 }],
    });
    const user = render_([], twrrWithData);
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Offensif / Défensif'));
    expect(linePoints(indexPlot())).toEqual(['100,105', '100,98']);

    await user.click(legendButton('Offensif'));
    expect(isLegendHidden('Offensif')).toBe(false);
    expect(isLegendHidden('Défensif')).toBe(true);
    expect(linePoints(indexPlot())).toEqual(['100,105']);
  });

  it.each([
    ['Pools', 'pools', 'Asie', 'Or'],
    ['Positions', 'positions', 'AAPL', 'TSLA'],
  ])('clicking a legend button in the %s view hides the other series', async (toggle, key, first, second) => {
    const [d1, d2] = recentDates();
    const parts = { [key]: { [first]: series2(d1, d2, 110), [second]: series2(d1, d2, 95) } };
    const user = render_([], twrr(parts));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId(`toggle-${toggle}`));
    expect(linePoints(indexPlot())).toEqual(['100,110', '100,95']);

    await user.click(legendButton(first));
    expect(isLegendHidden(second)).toBe(true);
    expect(linePoints(indexPlot())).toEqual(['100,110']);
  });

  it('shows "Aucune donnée disponible." in the wealth chart when there are no daily snapshots', () => {
    render_();
    expect(screen.getByText('Aucune donnée disponible.')).toBeInTheDocument();
    expect(screen.queryByTestId('chart-area')).toBeNull();
  });

  it('draws the wealth chart from the daily snapshots', () => {
    render_(mockDailySnapshots);
    expect(screen.getByText(/Évolution du patrimoine/i)).toBeInTheDocument();
    expect(screen.queryByText('Aucune donnée disponible.')).toBeNull();
    expect(within(patrimoinePlot()).getByTestId('chart-area')).toHaveAttribute('data-points', '10000,11000');
  });

  it('shows ↺ Réinitialiser zoom only after a brush zoom, and clicking it zooms back to the selected time scale', async () => {
    mockChartRect();
    const user = render_(mockDailySnapshots);
    const initialZoom = zoomOf(indexPlot());
    expect(initialZoom.start).not.toBe('');
    expect(resetZoomButtons()).toHaveLength(0);

    dragBrush(indexPlot(), 100, 500);
    expect(resetZoomButtons()).toHaveLength(1);
    expect(zoomOf(indexPlot())).not.toEqual(initialZoom);

    await user.click(resetZoomButtons()[0]);
    expect(resetZoomButtons()).toHaveLength(0);
    const [start, end] = scaleToDateRange('1Y')!.x;
    expect(zoomOf(indexPlot())).toEqual({ start: start.toISOString(), end: end.toISOString() });
  });

  it('a brush on a zero-width index chart draws the brush rectangle while dragging but zooms nothing', () => {
    render_(mockDailySnapshots);
    const plot = indexPlot();
    const initialZoom = zoomOf(plot);

    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    fireEvent.mouseMove(plot, { clientX: 200, clientY: 50 });
    expect(brushOverlay(plot)).toBeInTheDocument();
    fireEvent.mouseUp(plot);
    expect(brushOverlay(plot)).toBeNull();
    expect(zoomOf(plot)).toEqual(initialZoom);
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('leaving the wealth chart while dragging cancels the brush', () => {
    render_(mockDailySnapshots);
    const plot = patrimoinePlot();

    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    fireEvent.mouseMove(plot, { clientX: 200, clientY: 50 });
    expect(brushOverlay(plot)).toBeInTheDocument();
    fireEvent.mouseLeave(plot);
    expect(brushOverlay(plot)).toBeNull();
    expect(resetZoomButtons()).toHaveLength(0);
  });

  describe('historical holdings modal', () => {
    it('clicking a snapshot row opens the modal for that date and total', async () => {
      mockUseHoldingsAtDate.mockReturnValue(queryResult([]));
      const user = render_(mockDailySnapshots);

      const modal = await openSnapshot(user, '2024-01-01');
      expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Positions actuelles 2024-01-01 — Total 10000.00 €');
      expect(mockUseHoldingsAtDate).toHaveBeenLastCalledWith('1', '2024-01-01');
    });

    it('closing the modal removes it', async () => {
      mockUseHoldingsAtDate.mockReturnValue(queryResult([]));
      const user = render_(mockDailySnapshots);

      const modal = await openSnapshot(user, '2024-01-01');
      await user.click(within(modal).getByText('Close'));
      expect(screen.queryByTestId('modal')).toBeNull();
    });

    it('shows a spinner while the holdings at that date load', async () => {
      mockUseHoldingsAtDate.mockReturnValue({ data: undefined, isLoading: true });
      const user = render_(mockDailySnapshots);

      const modal = await openSnapshot(user, '2024-01-01');
      expect(within(modal).getByTestId('spinner-lg')).toBeInTheDocument();
    });

    it('shows "Aucune position à cette date." when there are no holdings at that date', async () => {
      mockUseHoldingsAtDate.mockReturnValue(queryResult([]));
      const user = render_(mockDailySnapshots);

      const modal = await openSnapshot(user, '2024-01-01');
      expect(within(modal).getByText('Aucune position à cette date.')).toBeInTheDocument();
    });

    it('groups the holdings by pool with each pool total and share, largest holding first', async () => {
      mockUseHoldingsAtDate.mockReturnValue(queryResult([
        makeHolding({ ticker: 'AAPL', pool_id: 1, pool_name: 'Asie', quantity: 10, last_price: 150, value_eur: 2000, currency: 'USD' }),
        makeHolding({ ticker: 'TSLA', pool_id: 2, pool_name: 'Non assigné', quantity: 5, last_price: 200, value_eur: 1000, currency: 'USD' }),
        makeHolding({ ticker: 'MSFT', pool_id: 1, pool_name: 'Asie', quantity: 8, last_price: 300, value_eur: 2400, currency: 'USD' }),
      ]));
      const user = render_(mockDailySnapshots);

      const modal = await openSnapshot(user, '2024-01-01');
      const asie = within(modal).getByRole('table', { name: 'Asie' });
      const tickers = within(asie).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
      expect(tickers).toEqual(['MSFT', 'AAPL']);
      const asieGroup = asie.closest('.chart-pool-group') as HTMLElement;
      expect(within(asieGroup).getByText('4400.00 €')).toBeInTheDocument();
      // 4400 / 10000 snapshot total
      expect(within(asieGroup).getByText('44.0 %')).toBeInTheDocument();
      expect(within(within(modal).getByRole('table', { name: 'Non assigné' })).getByText('TSLA')).toBeInTheDocument();
    });

    it('clicking a composable ticker opens the composition modal, and closing it clears the state', async () => {
      mockUseHoldingsAtDate.mockReturnValue(queryResult([makeHolding({
        ticker: 'AAPL', pool_id: 1, pool_name: 'Asie', instrument_type: 'ETF',
        quantity: 10, last_price: 150, value_eur: 2000, currency: 'USD',
      })]));
      const user = render_(mockDailySnapshots);

      const snapshotModal = await openSnapshot(user, '2024-01-01');
      await user.click(within(snapshotModal).getByText('AAPL'));
      expect(screen.getAllByTestId('modal')).toHaveLength(2);

      await user.click(screen.getAllByText('Close')[1]);
      expect(screen.getAllByTestId('modal')).toHaveLength(1);
    });
  });
});
