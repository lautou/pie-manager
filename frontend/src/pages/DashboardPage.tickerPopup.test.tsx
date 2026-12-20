// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: the ticker popup, opened by clicking an asset in the treemap.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding, makeTickerCapitalGains } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockUseCapitalGains, mockDashboard, mockPositions,
  mockCapitalGains, resetDashboardMocks,
} from '../../tests/utils/dashboard-page-mocks';
import { ui } from '../theme/uiColors';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('recharts', async () => (await import('../../tests/utils/dashboard-page-mocks')).rechartsMock());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>(), { showCurrency: true }));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());

import DashboardPage from './DashboardPage';

/** Renders the dashboard with these holdings and AAPL capital gains (none when omitted). */
function renderDashboard(holdings: unknown, aaplGains?: Parameters<typeof makeTickerCapitalGains>[0]) {
  mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
  mockUseHoldings.mockReturnValue({ data: holdings });
  mockUseCapitalGains.mockReturnValue(queryResult(aaplGains
    ? { ...mockCapitalGains, tickers: [makeTickerCapitalGains({ ticker: 'AAPL', ...aaplGains })] }
    : mockCapitalGains));
  const user = userEvent.setup({ delay: null });
  render(<DashboardPage />);
  return user;
}

/** Clicks the treemap's AAPL leaf (see rechartsMock) and returns the ticker popup. */
async function openAaplPopup(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByTestId('treemap'));
  return screen.getByTestId('modal');
}

/** The popup field labelled `label` (its label and value). */
function field(modal: HTMLElement, label: string): HTMLElement {
  return within(modal).getByText(label, { selector: '.dash-field-label' }).parentElement as HTMLElement;
}

/** The text of the popup field labelled `label`, without the label. */
const fieldText = (modal: HTMLElement, label: string) => field(modal, label).textContent!.slice(label.length);

describe('DashboardPage — ticker popup', () => {
  beforeEach(resetDashboardMocks);

  it('clicking a treemap leaf node opens the popup of that ticker, titled with its product name', async () => {
    const user = renderDashboard(mockPositions);
    const modal = await openAaplPopup(user);
    expect(within(modal).getByTestId('modal-title')).toHaveTextContent('AAPL — Apple');
  });

  it('clicking a pool\'s stand-in cell (no known position) opens no "not found" popup', async () => {
    const user = renderDashboard(mockPositions);
    await user.click(screen.getByTestId('treemap-placeholder'));
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
  });

  it('clicking a treemap pool node opens no ticker popup', async () => {
    const user = renderDashboard(mockPositions);
    await user.click(screen.getByTestId('treemap-pool'));
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
  });

  it('shows the position pool with its strategy, value and share of invested assets, quantity and price', async () => {
    const user = renderDashboard([makeHolding({
      ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie', quantity: 10,
      last_price: 150, last_price_date: '2024-02-01', value_eur: 9900, currency: 'USD',
    })]);
    const modal = await openAaplPopup(user);
    expect(fieldText(modal, 'Pool')).toBe('Asie (Offensive)');
    // 9900 / 99000 invested
    expect(fieldText(modal, 'Valeur EUR')).toBe('9900.00 €(10.0 % investi)');
    expect(fieldText(modal, 'Quantité')).toBe('10');
    expect(fieldText(modal, 'Dernier prix')).toBe('150 USD01/02/2024');
    // No gains for AAPL in the capital gains → no CUMP field
    expect(within(modal).queryByText('PRU (CUMP)')).toBeNull();
  });

  it('clicking the ticker in the position-detail modal opens the composition modal, and closing it clears the state', async () => {
    const user = renderDashboard([{ ...mockPositions[0], instrument_type: 'ETF' }]);
    const positionModal = await openAaplPopup(user);

    await user.click(within(positionModal).getByText('AAPL'));
    expect(screen.getAllByTestId('modal')).toHaveLength(2);

    await user.click(screen.getAllByTestId('modal-close')[1]);
    expect(screen.getAllByTestId('modal')).toHaveLength(1);
  });

  it.each([
    ['the ticker is not in the holdings', []],
    ['the holdings have not loaded', undefined],
  ])('shows the not-found message when %s', async (_name, holdings) => {
    const user = renderDashboard(holdings);
    const modal = await openAaplPopup(user);
    expect(within(modal).getByText('Position introuvable.')).toBeInTheDocument();
    expect(within(modal).getByTestId('modal-title')).toHaveTextContent(/^AAPL$/);
  });

  it.each([
    ['a gain with a + prefix in the success colour', { cump: 100, unrealized_pv: 500, cost_basis_eur: 1000 }, '+500.00 €(+50.0 %)', ui.text.success],
    ['a loss without prefix in the danger colour', { cump: 200, unrealized_pv: -300, cost_basis_eur: 1500 }, '-300.00 €(-20.0 %)', ui.text.danger],
    ['a zero gain with no % (zero cost basis) in the neutral colour', { cump: 150, unrealized_pv: 0, cost_basis_eur: 0 }, /^0\.00 €$/, ui.text.subtle],
  ])('shows the CUMP and %s', async (_name, gains, text, color) => {
    const user = renderDashboard(mockPositions, { realized_pv_total: 0, ...gains });
    const modal = await openAaplPopup(user);
    expect(fieldText(modal, 'PRU (CUMP)')).toBe(`${gains.cump} EUR`);
    const pv = field(modal, 'PV latente').querySelector('strong')!;
    expect(pv).toHaveTextContent(text);
    expect(pv.style.color).toBe(color);
  });

  it('falls back to a dash for a null pool name and EUR for a null currency', async () => {
    const user = renderDashboard([{
      ticker: 'AAPL', product_name: 'Apple', pool_id: null, pool_name: null, quantity: 10,
      last_price: 150, last_price_date: null, last_price_source: 'yahoo', value_eur: 1500, currency: null,
    }]);
    const modal = await openAaplPopup(user);
    expect(fieldText(modal, 'Pool')).toBe('—');
    expect(fieldText(modal, 'Dernier prix')).toBe('150 EUR');
  });

  it('omits the strategy suffix when the position pool no longer exists', async () => {
    const user = renderDashboard([makeHolding({
      ticker: 'AAPL', product_name: 'Apple', pool_id: 99, pool_name: 'NonExistentPool',
      quantity: 10, last_price: 150, last_price_date: null, value_eur: 1500, currency: 'USD',
    })]);
    const modal = await openAaplPopup(user);
    expect(fieldText(modal, 'Pool')).toBe('NonExistentPool');
  });

  it('closes when its close button is clicked', async () => {
    const user = renderDashboard(mockPositions);
    const modal = await openAaplPopup(user);
    await user.click(within(modal).getByTestId('modal-close'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });
});
