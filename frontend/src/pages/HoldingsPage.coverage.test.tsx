// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * HoldingsPage pool table: sorting by product name and EUR value, and the unsortable columns.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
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

// Th mock that tracks column index and toggles direction
vi.mock('@patternfly/react-table', () => ({
  Table: ({ children, 'aria-label': ariaLabel }: any) => (
    <table aria-label={ariaLabel}>{children}</table>
  ),
  Thead: ({ children }: any) => <thead>{children}</thead>,
  Tbody: ({ children }: any) => <tbody>{children}</tbody>,
  Tr: ({ children, style }: any) => <tr style={style}>{children}</tr>,
  Th: ({ children, sort }: any) => {
    if (!sort) return <th>{children}</th>;
    const { onSort, sortBy, columnIndex } = sort;
    const handleClick = () => {
      const nextDir =
        sortBy?.index === columnIndex && sortBy?.direction === 'asc' ? 'desc' : 'asc';
      onSort?.({} as any, columnIndex, nextDir);
    };
    return (
      <th data-testid={`sort-col-${columnIndex}`} onClick={handleClick}>
        {children}
      </th>
    );
  },
  Td: ({ children, colSpan }: any) => <td colSpan={colSpan}>{children}</td>,
  SortByDirection: { asc: 'asc', desc: 'desc' },
}));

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

vi.mock('../hooks/useSyncStatus', () => ({
  useSyncStatus: () => ({ data: { failed_tickers: [] } }),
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

const positionAAP = makeHolding({
  ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie',
  quantity: 10, last_price: 150, last_price_source: 'yahoo', value_eur: 1500, currency: 'USD',
});

// Its product name sorts before AAPL's, the opposite of the ticker and value orders.
const positionTSLA = makeHolding({
  ticker: 'TSLA', product_name: 'Alpha Tesla', pool_id: 1, pool_name: 'Asie',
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

function renderedTickers(): string[] {
  return Array.from(document.querySelectorAll('tbody tr td:first-child strong')).map(
    (el) => el.textContent ?? '',
  );
}

describe('PoolPositionsTable sorting by value and product name', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([positionAAP, positionTSLA]));
    mockUseCapitalGains.mockReturnValue(queryResult(capitalGains));
  });

  // POS_COL = { ticker:0, name:1, qty:2, price:3, totalEur:4, totalNative:5, pctPool:6, source:7, ... }

  it('lists positions by product name ascending by default', () => {
    render(<HoldingsPage />);
    expect(renderedTickers()).toEqual(['TSLA', 'AAPL']);
  });

  it('sorts by product name descending, then ascending again, on successive clicks', async () => {
    const user = userEvent.setup({ delay: null });
    render(<HoldingsPage />);
    await user.click(screen.getByTestId('sort-col-1'));
    expect(renderedTickers()).toEqual(['AAPL', 'TSLA']);
    await user.click(screen.getByTestId('sort-col-1'));
    expect(renderedTickers()).toEqual(['TSLA', 'AAPL']);
  });

  it('sorts by EUR value ascending (AAPL 1500 first), then descending', async () => {
    const user = userEvent.setup({ delay: null });
    render(<HoldingsPage />);
    await user.click(screen.getByTestId('sort-col-4'));
    expect(renderedTickers()).toEqual(['AAPL', 'TSLA']);
    await user.click(screen.getByTestId('sort-col-4'));
    expect(renderedTickers()).toEqual(['TSLA', 'AAPL']);
  });

  it.each(['Quantité', 'Dernier prix', 'Valeur devise', 'Source prix'])(
    'the %s column is not sortable: clicking it keeps the order',
    async (label) => {
      const user = userEvent.setup({ delay: null });
      render(<HoldingsPage />);
      const header = screen.getByText(label).closest('th') as HTMLElement;
      expect(header).not.toHaveAttribute('data-testid');
      await user.click(header);
      expect(renderedTickers()).toEqual(['TSLA', 'AAPL']);
    },
  );
});
