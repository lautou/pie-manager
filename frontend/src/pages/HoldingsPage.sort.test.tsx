// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Branch-coverage tests for PoolPositionsTable sorting logic in PositionsPage.
 *
 * This file uses a custom `Th` stub that fires `sort.onSort` when clicked,
 * enabling tests to trigger all sort switch-case branches and verify the
 * resulting DOM order.  It must live in a separate file from the main
 * PositionsPage.test.tsx so each file gets its own module-level vi.mock()
 * hoisting context.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeCapitalGains, makeDashboard, makeHolding, makePoolDashboard, makeTickerCapitalGains } from '../../tests/utils/factories';

// ── react-router-dom ────────────────────────────────────────────────────────
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// ── PatternFly core (override Tooltip to render title for assertions) ───────
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Tooltip: ({ children, content }: any) => (
    <div title={typeof content === 'string' ? content : String(content ?? '')}>
      {children}
    </div>
  ),
}));

// ── PatternFly table — custom Th that calls sort.onSort on click ─────────────
//
// The stub toggles direction: first click = 'asc', second click = 'desc',
// matching the PatternFly toggle behaviour expected by the component.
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
      // Toggle: if currently asc for this column → desc; else → asc
      const nextDir =
        sortBy?.index === columnIndex && sortBy?.direction === 'asc'
          ? 'desc'
          : 'asc';
      onSort?.({} as any, columnIndex, nextDir);
    };
    return (
      <th
        data-testid={`sort-col-${columnIndex}`}
        data-dir={sortBy?.index === columnIndex ? sortBy?.direction : undefined}
        onClick={handleClick}
      >
        {children}
      </th>
    );
  },
  Td: ({ children, colSpan }: any) => <td colSpan={colSpan}>{children}</td>,
  SortByDirection: { asc: 'asc', desc: 'desc' },
}));

// ── PatternFly icons ─────────────────────────────────────────────────────────
vi.mock('@patternfly/react-icons', () => pfIconStubs);

// ── SyncBadge ────────────────────────────────────────────────────────────────
vi.mock('../components/SyncBadge', () => ({
  default: () => <span data-testid="sync-badge" />,
}));

// ── format utils ─────────────────────────────────────────────────────────────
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

// ── useSyncStatus ─────────────────────────────────────────────────────────────
vi.mock('../hooks/useSyncStatus', () => ({
  useSyncStatus: () => ({ data: { failed_tickers: [] } }),
}));

// ── holdings.utils ────────────────────────────────────────────────────────────
vi.mock('./holdings/holdings.utils', () => ({
  UNASSIGNED_POOL_KEY: '__unassigned__',
  groupAndSort: (positions: any[], pools: any[]) =>
    pools.map((pool: any) => ({
      pool,
      poolName: pool.name,
      holdings: positions.filter((p: any) => p.pool_name === pool.name),
    })),
}));

// ── API queries ───────────────────────────────────────────────────────────────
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

// ── Shared fixtures ───────────────────────────────────────────────────────────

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

/** Two positions in the same pool to make sort order observable */
const positionAAP = makeHolding({
  ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie',
  quantity: 10, last_price: 150, last_price_source: 'yahoo', value_eur: 1500, currency: 'USD',
});

// Its product name sorts before AAPL's, so the default (name) order is TSLA, AAPL.
const positionTSLA = makeHolding({
  ticker: 'TSLA', product_name: 'Alpha Tesla', pool_id: 1, pool_name: 'Asie',
  quantity: 5, last_price: 200, last_price_source: 'yahoo', value_eur: 3000, currency: 'USD',
});

const twoPositions = [positionAAP, positionTSLA];

const capitalGainsBothPositive = makeCapitalGains({
  tickers: [
    makeTickerCapitalGains({
      ticker: 'AAPL',
      product_name: 'Apple Inc',
      cump: 140,
      qty_held: 10,
      cost_basis_eur: 1400,
      current_value_eur: 1500,
      unrealized_pv: 100,     // positive → green
      realized_pv_total: 50,
    }),
    makeTickerCapitalGains({
      ticker: 'TSLA',
      product_name: 'Tesla Inc',
      cump: 250,
      qty_held: 5,
      cost_basis_eur: 1250,
      current_value_eur: 1000,
      unrealized_pv: -250,    // negative → red (ui.text.danger)
      realized_pv_total: 0,
    }),
  ],
  total_unrealized_pv: -150,
  total_realized_pv: 50,
  total_pv: -100,
});

import HoldingsPage from './HoldingsPage';
import { ui } from '../theme/uiColors';

// ── Helper: returns text of all ticker cells in rendered order ────────────────
function renderedTickers(): string[] {
  // The ticker cells contain <strong>TICKER</strong> followed by StalePriceBadge.
  // We find all <strong> elements inside the table body rows.
  return Array.from(document.querySelectorAll('tbody tr td:first-child strong')).map(
    (el) => el.textContent ?? '',
  );
}

// ── Helper: full setup ────────────────────────────────────────────────────────
function setup(
  positions = twoPositions,
  capitalGains = capitalGainsBothPositive,
) {
  mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
  mockUseHoldings.mockReturnValue(queryResult(positions));
  mockUseCapitalGains.mockReturnValue(queryResult(capitalGains));
  return userEvent.setup({ delay: null });
}

// ─────────────────────────────────────────────────────────────────────────────

/** The unrealized gain and gain ratio cells of a ticker's row. */
function pvCells(ticker: string): HTMLElement[] {
  const row = screen.getByText(ticker, { selector: 'strong *, strong' }).closest('tr') as HTMLElement;
  return within(row).getAllByRole('cell').slice(-2);
}

const pvSpan = (cell: HTMLElement) => cell.querySelector('span') as HTMLElement;

describe('PoolPositionsTable — gain colours and sorting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('colours a gain green and a loss red, in both the value and ratio cells', () => {
    setup();
    render(<HoldingsPage />);
    const [aaplPv, aaplPct] = pvCells('AAPL');
    const [tslaPv, tslaPct] = pvCells('TSLA');
    expect(aaplPv).toHaveTextContent('+100.00 €');
    expect(pvSpan(aaplPv).style.color).toBe(ui.text.success);
    expect(pvSpan(aaplPct).style.color).toBe(ui.text.success);
    expect(tslaPv).toHaveTextContent('-250.00 €');
    expect(tslaPct).toHaveTextContent('-20.00 %');
    expect(pvSpan(tslaPv).style.color).toBe(ui.text.danger);
    expect(pvSpan(tslaPct).style.color).toBe(ui.text.danger);
  });

  it('shows a zero gain unsigned and grey, with no ratio without cost basis', () => {
    setup([positionAAP], {
      ...capitalGainsBothPositive,
      tickers: [{ ...capitalGainsBothPositive.tickers[0], unrealized_pv: 0, cost_basis_eur: 0 }],
    });
    render(<HoldingsPage />);
    const [pv, pct] = pvCells('AAPL');
    expect(pv.textContent).toBe('0.00 €');
    expect(pvSpan(pv).style.color).toBe(ui.text.subtle);
    expect(pct.textContent).toBe('—');
  });

  // AAPL: value 1500 (33 % of the pool), gain 100 on 1400 (7.1 %)
  // TSLA: value 3000 (67 % of the pool), loss 250 on 1250 (-20 %)
  it.each([
    ['ticker', 0, ['AAPL', 'TSLA']],
    ['% pool', 6, ['AAPL', 'TSLA']],
    ['unrealized gain', 8, ['TSLA', 'AAPL']],
    ['unrealized gain ratio', 9, ['TSLA', 'AAPL']],
  ])('sorts by %s ascending, then descending', async (_label, col, ascending) => {
    const user = setup();
    render(<HoldingsPage />);
    await user.click(screen.getByTestId(`sort-col-${col}`));
    expect(renderedTickers()).toEqual(ascending);
    await user.click(screen.getByTestId(`sort-col-${col}`));
    expect(renderedTickers()).toEqual([...ascending].reverse());
  });

  // Each case is run with the special ticker on either side, so both operands of the
  // comparator take the fallback.
  it.each([
    // A missing ticker sorts above a loss and below a gain, on either comparator side.
    // AAPL +100 (7.1 %), TSLA no data → 0
    ['TSLA', 'gain', [capitalGainsBothPositive.tickers[0]], ['TSLA', 'AAPL']],
    // TSLA +100 (8 %), AAPL no data → 0
    ['AAPL', 'gain', [{ ...capitalGainsBothPositive.tickers[1], unrealized_pv: 100 }], ['AAPL', 'TSLA']],
    // AAPL -50 (-3.6 %), TSLA no data → 0
    ['TSLA', 'loss', [{ ...capitalGainsBothPositive.tickers[0], unrealized_pv: -50 }], ['AAPL', 'TSLA']],
    // TSLA -250 (-20 %), AAPL no data → 0
    ['AAPL', 'loss', [capitalGainsBothPositive.tickers[1]], ['TSLA', 'AAPL']],
  ])('sorts %s, missing from the capital gains, as a 0 gain and a 0 ratio against a %s', async (_missing, _other, tickers, ascending) => {
    const user = setup(twoPositions, { ...capitalGainsBothPositive, tickers });
    render(<HoldingsPage />);
    await user.click(screen.getByTestId('sort-col-8'));
    expect(renderedTickers()).toEqual(ascending);
    await user.click(screen.getByTestId('sort-col-0'));
    await user.click(screen.getByTestId('sort-col-0')); // TSLA, AAPL
    await user.click(screen.getByTestId('sort-col-9'));
    expect(renderedTickers()).toEqual(ascending);
  });

  it.each([
    // AAPL: -100 on no cost basis → 0 %; TSLA: -50 on 1250 → -4 %
    ['AAPL', { cost_basis_eur: 0, unrealized_pv: -100 }, { cost_basis_eur: 1250, unrealized_pv: -50 }, ['TSLA', 'AAPL']],
    // TSLA: -100 on no cost basis → 0 %; AAPL: -50 on 1400 → -3.6 %
    ['TSLA', { cost_basis_eur: 1400, unrealized_pv: -50 }, { cost_basis_eur: 0, unrealized_pv: -100 }, ['AAPL', 'TSLA']],
  ])('sorts a loss on %s with no cost basis as a 0 %% ratio, not an infinite loss', async (_ticker, aapl, tsla, ascending) => {
    const user = setup(twoPositions, {
      ...capitalGainsBothPositive,
      tickers: [
        { ...capitalGainsBothPositive.tickers[0], ...aapl },
        { ...capitalGainsBothPositive.tickers[1], ...tsla },
      ],
    });
    render(<HoldingsPage />);
    await user.click(screen.getByTestId('sort-col-9'));
    expect(renderedTickers()).toEqual(ascending);
  });
});
