// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PositionsPage
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeCapitalGains, makeDashboard, makeHolding, makePoolDashboard, makeTickerCapitalGains } from '../../tests/utils/factories';

// Mock react-router-dom
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// Mock PatternFly core — override Tooltip to render title prop for test assertions,
// and Modal to expose an onClose trigger (generic stub has no close affordance)
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Tooltip: ({ children, content }: any) => (
    <div title={typeof content === 'string' ? content : String(content ?? '')}>
      {children}
    </div>
  ),
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <button data-testid="modal-close" onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div>{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
}));

// Mock PatternFly table
vi.mock('@patternfly/react-table', () => pfTableStubs);

// Mock PatternFly icons
vi.mock('@patternfly/react-icons', () => pfIconStubs);

// Mock SyncBadge
vi.mock('../components/SyncBadge', () => ({
  default: () => <span data-testid="sync-badge" />,
}));

// Mock format utils
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatUnitPrice: (v: number, _c?: string) => `${v} €`,
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatPct1: (val: number) => `${val.toFixed(1)} %`,
  formatPct2: (val: number, withSign?: boolean) =>
    `${withSign && val > 0 ? '+' : ''}${val.toFixed(2)} %`,
  formatNativeCurrency: (val: number, currency: string, maxDecimals = 3) => `${val.toFixed(maxDecimals)} ${currency}`,
}));


// Mock hooks
vi.mock('../hooks/useSyncStatus', () => ({
  useSyncStatus: () => ({ data: { failed_tickers: [] } }),
}));

// Mock holdings.utils
vi.mock('./holdings/holdings.utils', () => ({
  UNASSIGNED_POOL_KEY: '__unassigned__',
  groupAndSort: (positions: any[], pools: any[]) => {
    const groups = pools.map((pool: any) => ({
      pool,
      poolName: pool.name,
      holdings: positions.filter((p: any) => p.pool_name === pool.name),
    }));
    // Like the real helper, holdings with no pool land in a trailing unassigned group.
    const unassigned = positions.filter((p: any) => p.pool_name == null);
    return unassigned.length > 0
      ? [...groups, { pool: null, poolName: '__unassigned__', holdings: unassigned }]
      : groups;
  },
}));

// Mock API queries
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

const mockCapitalGains = makeCapitalGains({
  tickers: [
    makeTickerCapitalGains({
      ticker: 'AAPL', product_name: 'Apple Inc', cump: 140.0, qty_held: 10, cost_basis_eur: 1400,
      current_value_eur: 1500, unrealized_pv: 100, realized_pv_total: 50,
    }),
  ],
  total_unrealized_pv: 100,
  total_realized_pv: 50,
  total_pv: 150,
});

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

const mockPositions = [
  makeHolding({
    ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie',
    quantity: 10, last_price: 150, last_price_source: 'yahoo', value_eur: 1500, currency: 'USD',
  }),
];

const mockManuelPosition = makeHolding({
  ticker: 'OR.PHYSIQUE', product_name: 'Or Physique (auCoffre)', instrument_type: 'Or physique',
  pool_id: 2, pool_name: 'Or',
  quantity: 72, last_price: 32336.34, last_price_date: '2026-05-16',
  last_price_source: 'manual', value_eur: 32336.34, currency: 'EUR',
});

import HoldingsPage from './HoldingsPage';
import { StalePriceBadge } from '../components/PriceBadges';

function renderPage(holdings: unknown[] = mockPositions, dashboard: unknown = mockDashboard) {
  mockUseDashboard.mockReturnValue(queryResult(dashboard));
  mockUseHoldings.mockReturnValue(queryResult(holdings));
  render(<HoldingsPage />);
}

/** Cell texts of the holdings-table row whose product name is `productName`. */
function rowCells(productName: string): string[] {
  const row = screen.getByText(productName, { selector: 'td' }).closest('tr') as HTMLElement;
  return within(row).getAllByRole('cell').map((cell) => cell.textContent ?? '');
}

/** The large figure of a card, found from its title. */
function cardText(title: string): string {
  return screen.getByText(title).parentElement?.textContent ?? '';
}

describe('HoldingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: capital gains returns mock data
    mockUseCapitalGains.mockReturnValue(queryResult(mockCapitalGains));
  });

  afterEach(() => {
    // Restore real timers to prevent fake timer state leaking between tests
    vi.useRealTimers();
  });

  it('shows spinner when loading', () => {
    mockUseDashboard.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    mockUseHoldings.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<HoldingsPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('shows error message when dashboard errors', () => {
    mockUseDashboard.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    mockUseHoldings.mockReturnValue(queryResult([]));
    render(<HoldingsPage />);
    expect(screen.getByText(/Erreur lors du chargement des positions/i)).toBeInTheDocument();
  });

  it('shows error message when positions errors', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    render(<HoldingsPage />);
    expect(screen.getByText(/Erreur lors du chargement des positions/i)).toBeInTheDocument();
  });

  it('renders the title, the cash card, the KPI cards and the grand total', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Positions actuelles');
    expect(cardText('Liquidités disponibles')).toContain('1000.00 €');
    expect(cardText('Total portefeuille')).toContain('100000.00 €');
    // 50000 of 99000 invested = 50.5 %
    expect(cardText('Offensif')).toContain('50000.00 €50.5 %');
    expect(cardText('Défensif')).toContain('50000.00 €50.5 %');
    expect(cardText('Positions investies')).toContain('1500.00 €');
    expect(cardText('Total positions :')).toContain('1500.00 €');
  });

  it('leaves cash holdings out of the pool tables and the invested totals', () => {
    renderPage([
      ...mockPositions,
      makeHolding({ ticker: 'LIQUIDITE.EURO', product_name: 'Cash EUR', pool_id: 1, pool_name: 'Asie', value_eur: 700 }),
    ]);
    expect(screen.queryByText('Cash EUR')).toBeNull();
    expect(cardText('Positions investies')).toContain('1500.00 €');
    expect(cardText('Total positions :')).toContain('1500.00 €');
  });

  it('renders one card per pool holding positions, with its strategy, total and target vs actual share', () => {
    const emptyPool = makePoolDashboard({ id: 3, name: 'Europe', strategy: 'Defensive' });
    renderPage(mockPositions, { ...mockDashboard, pools: [...mockDashboard.pools, emptyPool] });
    const title = screen.getByText('Asie').parentElement as HTMLElement;
    expect(title).toHaveTextContent('AsieOffensive1500.00 €· cible 25.0 % · actuel 25.0 %');
    expect(screen.getByRole('table', { name: 'Positions Asie' })).toBeInTheDocument();
    // A pool with no position gets no card
    expect(screen.queryByText('Europe')).toBeNull();
  });

  it('renders a position row with its quantity, price, values, pool share, source and gains', () => {
    renderPage();
    // native value 1500 / 150 = 10 USD; gain ratio 100 / 1400 = 7.14 %
    expect(rowCells('Apple').slice(1)).toEqual([
      'Apple', '10', '150 €', '1500.00 €', '10 USD', '100.0 %', 'yahoo', '+100.00 €', '+7.14 %',
    ]);
  });

  it('clicking a composable ticker opens the composition modal, and closing it clears the state', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    const etfPosition = { ...mockPositions[0], instrument_type: 'ETF' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([etfPosition]));
    render(<HoldingsPage />);

    await user.click(screen.getByText('AAPL'));
    expect(screen.getByTestId('modal')).toBeInTheDocument();

    await user.click(screen.getByTestId('modal-close'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('shows manual price badge for manual source', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    const manualPositions = [{ ...mockPositions[0], last_price_source: 'manual' }];
    mockUseHoldings.mockReturnValue(queryResult(manualPositions));
    render(<HoldingsPage />);
    expect(screen.getByText('manual')).toBeInTheDocument();
  });

  it('shows positions without pool_name as "Non assigné"', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    const unassignedPositions = [{ ...mockPositions[0], pool_name: null, pool_id: null }];
    mockUseHoldings.mockReturnValue(queryResult(unassignedPositions));
    render(<HoldingsPage />);
    expect(screen.getByRole('table', { name: 'Positions Non assigné' })).toHaveTextContent('Apple');
    // No pool: no strategy badge nor target share
    expect(screen.getByText('Non assigné').parentElement).toHaveTextContent(/^Non assigné1500\.00 €$/);
  });

  it('Manuel category: shows "—" for Quantité and Dernier prix, date under Total EUR', () => {
    const orPool = { id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25, current_pct: 24, current_value_eur: 32336, gap_pct: -1 };
    const dashWithOr = { ...mockDashboard, pools: [...mockDashboard.pools, orPool] };
    mockUseDashboard.mockReturnValue(queryResult(dashWithOr));
    mockUseHoldings.mockReturnValue(queryResult([mockManuelPosition]));
    render(<HoldingsPage />);
    // Quantity and last price show '—', the price date sits under the EUR value
    expect(rowCells('Or Physique (auCoffre)').slice(1, 6)).toEqual([
      'Or Physique (auCoffre)', '—', '—', '32336.34 €2026-05-16', '—',
    ]);
  });

  // ── StalePriceBadge in PositionsPage table ───────────────────────────────

  it('StalePriceBadge: shows stale badge when last_price_date is > 2 days ago', () => {
    const staleDate = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const stalePosition = { ...mockPositions[0], last_price_date: staleDate, last_price_source: 'yahoo' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([stalePosition]));
    render(<HoldingsPage />);
    // Should find a label with text matching "Prix : Xj"
    const body = document.body.textContent ?? '';
    expect(body).toMatch(/Prix : \d+j/);
  });

  it('StalePriceBadge: shows no badge when last_price_date is within 2 days', () => {
    const freshDate = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const freshPosition = { ...mockPositions[0], last_price_date: freshDate, last_price_source: 'yahoo' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([freshPosition]));
    render(<HoldingsPage />);
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/Prix : \d+j/);
    expect(body).not.toContain('Prix inconnu');
  });

  it('StalePriceBadge: shows "Prix inconnu" when last_price_date is null', () => {
    const nullDatePosition = { ...mockPositions[0], last_price_date: null, last_price_source: 'yahoo' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([nullDatePosition]));
    render(<HoldingsPage />);
    expect(screen.getByText('Prix inconnu')).toBeInTheDocument();
  });

  it('StalePriceBadge: shows no badge for manual source even if date is old', () => {
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const manualStale = { ...mockPositions[0], last_price_date: oldDate, last_price_source: 'manual' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([manualStale]));
    render(<HoldingsPage />);
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/Prix : \d+j/);
    expect(body).not.toContain('Prix inconnu');
  });

  it('StalePriceBadge: shows no badge for manuel source (French spelling)', () => {
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const manuelStale = { ...mockPositions[0], last_price_date: oldDate, last_price_source: 'manuel' };
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult([manuelStale]));
    render(<HoldingsPage />);
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/Prix : \d+j/);
    expect(body).not.toContain('Prix inconnu');
  });

  // ── PV columns ──────────────────────────────────────────────────────────────

  it('renders PV latente column headers', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult(mockPositions));
    render(<HoldingsPage />);
    expect(screen.getByText('PV latente')).toBeInTheDocument();
    expect(screen.getByText('PV latente %')).toBeInTheDocument();
  });

  it('shows PV latente value for a position in the pvMap', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult(mockPositions));
    render(<HoldingsPage />);
    // AAPL is in mockCapitalGains with unrealized_pv=100 on a 1400 cost basis
    expect(rowCells('Apple').slice(-2)).toEqual(['+100.00 €', '+7.14 %']);
  });

  it('shows "—" for PV latente when ticker not in pvMap', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    const unknownPosition = [{ ...mockPositions[0], ticker: 'UNKNOWN', product_name: 'Unknown' }];
    mockUseHoldings.mockReturnValue(queryResult(unknownPosition));
    render(<HoldingsPage />);
    expect(rowCells('Unknown').slice(-2)).toEqual(['—', '—']);
  });

  it('shows pool PV subtotal row when pvMap has data', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult(mockPositions));
    render(<HoldingsPage />);
    const subtotal = screen.getByText('Sous-total pool').closest('tr') as HTMLElement;
    expect(within(subtotal).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Sous-total pool', '+100.00 €', '+7.14 %',
    ]);
  });

  it('shows no pool PV subtotal when no positions match pvMap', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    const unknownPositions = [{ ...mockPositions[0], ticker: 'UNKNOWN' }];
    mockUseHoldings.mockReturnValue(queryResult(unknownPositions));
    render(<HoldingsPage />);
    expect(screen.queryByText('Sous-total pool')).toBeNull();
  });

  it('uses empty pvMap when capital gains returns no data', () => {
    mockUseCapitalGains.mockReturnValue(queryResult(undefined));
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue(queryResult(mockPositions));
    render(<HoldingsPage />);
    expect(rowCells('Apple').slice(-2)).toEqual(['—', '—']);
    expect(screen.queryByText('Sous-total pool')).toBeNull();
  });
});

describe('StalePriceBadge unit', () => {
  it('returns null for manual source (English)', () => {
    const { container } = render(
      <StalePriceBadge lastPriceDate={null} source="manual" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('returns null for manuel source (French)', () => {
    const { container } = render(
      <StalePriceBadge lastPriceDate={null} source="manuel" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows "Prix inconnu" for null date and non-manual source', () => {
    render(<StalePriceBadge lastPriceDate={null} source="yahoo" />);
    expect(screen.getByText('Prix inconnu')).toBeInTheDocument();
  });

  it('shows no badge for a date 1 day ago', () => {
    const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const { container } = render(<StalePriceBadge lastPriceDate={oneDayAgo} source="yahoo" />);
    expect(container.firstChild).toBeNull();
  });

  it('shows no badge for a date exactly 2 days ago', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const { container } = render(<StalePriceBadge lastPriceDate={twoDaysAgo} source="yahoo" />);
    expect(container.firstChild).toBeNull();
  });

  it('shows badge for a date 3 days ago', () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    render(<StalePriceBadge lastPriceDate={threeDaysAgo} source="yahoo" />);
    expect(screen.getByText('Prix : 3j')).toBeInTheDocument();
  });

  it('shows badge with correct day count for a date 10 days ago', () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    render(<StalePriceBadge lastPriceDate={tenDaysAgo} source="yahoo" />);
    expect(screen.getByText('Prix : 10j')).toBeInTheDocument();
  });
});
