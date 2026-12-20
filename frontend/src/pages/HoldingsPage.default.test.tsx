// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * HoldingsPage edge cases: missing currency, stale-price tooltip, missing sync status and an
 * empty invested total.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs, pfTableStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeCapitalGains, makeDashboard, makeHolding, makePoolDashboard, makeTickerCapitalGains } from '../../tests/utils/factories';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Tooltip: ({ children, content }: any) => (
    <div title={typeof content === 'string' ? content : String(content ?? '')}>
      {children}
    </div>
  ),
}));

vi.mock('@patternfly/react-table', () => pfTableStubs);

vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../components/SyncBadge', () => ({
  default: () => <span data-testid="sync-badge" />,
}));

vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatUnitPrice: (v: number, _c?: string) => `${v} €`,
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatSignedEUR: (val: number) => `${val > 0 ? '+' : ''}${val.toFixed(2)} €`,
  formatPct2: (val: number, withSign?: boolean) =>
    `${withSign && val > 0 ? '+' : ''}${val.toFixed(2)} %`,
  formatPct1: (val: number, withSign?: boolean) =>
    `${withSign && val > 0 ? '+' : ''}${val.toFixed(1)} %`,
  formatNativeCurrency: (val: number, currency: string, maxDecimals = 3) => `${val.toFixed(maxDecimals)} ${currency}`,
}));

const mockUseSyncStatus = vi.fn(() => ({ data: { failed_tickers: [] as string[] } as { failed_tickers: string[] } | undefined }));

vi.mock('../hooks/useSyncStatus', () => ({
  useSyncStatus: () => mockUseSyncStatus(),
}));

vi.mock('./holdings/holdings.utils', () => ({
  UNASSIGNED_POOL_KEY: '__unassigned__',
  groupAndSort: (positions: any[], pools: any[]) =>
    pools.map((pool: any) => ({
      pool,
      poolName: pool.name,
      holdings: positions.filter((p: any) => p.pool_name === pool.name),
    })),
}));

const mockUseDashboard = vi.fn();
const mockUseHoldings = vi.fn();
const mockUseCapitalGains = vi.fn();

vi.mock('../api/queries', () => ({
  useDashboard: (...args: any[]) => mockUseDashboard(...args),
  useHoldings: (...args: any[]) => mockUseHoldings(...args),
  useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
  useEtfComposition: () => queryResult(undefined),
  usePoolAllocation: () => ({ data: undefined }),
}));

const mockDashboard = makeDashboard({
  total_eur: 100000,
  invested_eur: 99000,
  offensive_eur: 50000,
  defensive_eur: 50000,
  liquidity_eur: 1000,
  pools: [
    makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25 }),
  ],
});

const posA = makeHolding({
  ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie',
  quantity: 10, last_price: 150, last_price_source: 'yahoo', value_eur: 1500, currency: 'USD',
});

const posB = makeHolding({
  ticker: 'TSLA', product_name: 'Tesla', pool_id: 1, pool_name: 'Asie',
  quantity: 5, last_price: 200, last_price_source: 'yahoo', value_eur: 3000, currency: 'USD',
});

const capitalGains = makeCapitalGains({
  tickers: [
    makeTickerCapitalGains({ ticker: 'AAPL', product_name: 'Apple', cump: 140, qty_held: 10, cost_basis_eur: 1400, current_value_eur: 1500, unrealized_pv: 100, realized_pv_total: 50 }),
    makeTickerCapitalGains({ ticker: 'TSLA', product_name: 'Tesla', cump: 250, qty_held: 5, cost_basis_eur: 1250, current_value_eur: 3000, unrealized_pv: 1750, realized_pv_total: 0 }),
  ],
  total_unrealized_pv: 1850, total_realized_pv: 50, total_pv: 1900,
});

import HoldingsPage from './HoldingsPage';

/** Cell texts of the holdings-table row whose product name is `productName`. */
function rowCells(productName: string): string[] {
  const row = screen.getByText(productName, { selector: 'td' }).closest('tr') as HTMLElement;
  return within(row).getAllByRole('cell').map((cell) => cell.textContent ?? '');
}

const STALE_TOOLTIP = 'Prix non mis à jour lors de la dernière synchronisation';

/** The strategy share line under a KPI card's amount. */
function kpiShare(title: string): string {
  return screen.getByText(title).parentElement?.querySelector('.pt-kpi-sub')?.textContent ?? '';
}

describe('HoldingsPage — edge cases', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseSyncStatus.mockReturnValue({ data: { failed_tickers: [] } });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult(capitalGains));
  });

  it('treats a position with no currency as EUR: no native-currency value', () => {
    mockUseHoldings.mockReturnValue(queryResult([{ ...posA, currency: '' }]));
    render(<HoldingsPage />);
    // A USD position would show 1500 / 150 = 10 USD here
    expect(rowCells('Apple')[5]).toBe('—');
  });

  it('shows the last price date with a "not updated" tooltip for a ticker that failed to sync', () => {
    mockUseSyncStatus.mockReturnValue({ data: { failed_tickers: ['AAPL'] } });
    mockUseHoldings.mockReturnValue(queryResult([posA, posB]));
    render(<HoldingsPage />);
    expect(rowCells('Apple')[3]).toBe('150 €!01/01/2024'); // '!' is the stubbed warning icon
    expect(screen.getByTitle(STALE_TOOLTIP)).toHaveTextContent('01/01/2024');
    // TSLA synced fine: price only
    expect(rowCells('Tesla')[3]).toBe('200 €');
  });

  it('flags no ticker as stale when the sync status has no data', () => {
    mockUseSyncStatus.mockReturnValue({ data: undefined });
    mockUseHoldings.mockReturnValue(queryResult([posA]));
    render(<HoldingsPage />);
    expect(rowCells('Apple')[3]).toBe('150 €');
    expect(screen.queryByTitle(STALE_TOOLTIP)).toBeNull();
  });

  it.each([
    ['nothing is invested', 0, '–'],
    ['50000 of 99000 is invested', 99000, '50.5 %'],
  ])('strategy KPI shares when %s', (_label, investedEur, share) => {
    mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, invested_eur: investedEur }));
    mockUseHoldings.mockReturnValue(queryResult([posA]));
    render(<HoldingsPage />);
    expect(kpiShare('Offensif')).toBe(share);
    expect(kpiShare('Défensif')).toBe(share);
  });
});
