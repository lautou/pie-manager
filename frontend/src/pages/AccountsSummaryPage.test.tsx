// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for SyntheseComptesPage
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeAccountPosition, makeAccountSummary, makeCapitalGains, makeTickerCapitalGains } from '../../tests/utils/factories';

// Mock react-router-dom
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// Modal overridden to expose an onClose trigger (the generic stub has no
// close affordance)
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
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
  formatCashBreakdown: (b?: { currency: string; balance: number }[]) =>
    b && b.some((x) => x.currency !== 'EUR') ? b.map((x) => `${x.balance} ${x.currency}`).join(' · ') : '',
  formatUnitPrice: (v: number, c: string) => `${v} ${c}`,
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatSignedEUR: (val: number) => `${val > 0 ? '+' : ''}${val.toFixed(2)} €`,
  formatPct2: (val: number, withSign?: boolean) =>
    `${withSign && val > 0 ? '+' : ''}${val.toFixed(2)} %`,
  formatNativeCurrency: (val: number, currency: string, maxDecimals = 3) => `${val.toFixed(maxDecimals)} ${currency}`,
}));

// Mock API queries
const mockUseAccountsSummary = vi.fn();
const mockUseCapitalGains = vi.fn();

vi.mock('../api/queries', () => ({
  useAccountsSummary: (...args: any[]) => mockUseAccountsSummary(...args),
  useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
  useEtfComposition: () => queryResult(undefined),
}));

const mockAccountSummary = makeAccountSummary({
  id: 1,
  name: 'Degiro',
  cash_balance_eur: 1000,
  positions_value_eur: 9000,
  total_eur: 10000,
  positions: [
    makeAccountPosition({
      ticker: 'AAPL',
      product_name: 'Apple',
      category: 'Actif',
      quantity: 10,
      last_price: 150,
      last_price_date: '2024-01-01',
      last_price_source: 'yahoo',
      value_eur: 1500,
      currency: 'USD',
    }),
  ],
});

const mockAccountSummaryManualSource = {
  ...mockAccountSummary,
  id: 2,
  name: 'auCoffre.com',
  positions: [
    makeAccountPosition({
      ticker: 'GOLD',
      product_name: 'Or physique',
      category: 'Actif', instrument_type: 'Or physique',
      quantity: 72,
      last_price: 25480.50,
      last_price_date: '2026-03-02',
      last_price_source: 'manual',
      value_eur: 25480.50,
      currency: 'EUR',
    }),
  ],
};

const mockAccountSummaryNoPositions = {
  ...mockAccountSummary,
  id: 3,
  name: 'Revolut',
  positions: [],
  positions_value_eur: 0,
  cash_balance_eur: 500,
  total_eur: 500,
};

import AccountsSummaryPage from './AccountsSummaryPage';
import { StalePriceBadge } from '../components/PriceBadges';
import { ui } from '../theme/uiColors';
import { DEFAULT_SERIES_COLOR } from '../theme/chartPalette';

function renderAccounts(accounts: unknown[]) {
  mockUseAccountsSummary.mockReturnValue(queryResult(accounts));
  render(<AccountsSummaryPage />);
}

/** Gives every account the same capital gains (one ticker and its CUMP). */
function givenCump(ticker: string, cump: number) {
  mockUseCapitalGains.mockReturnValue(queryResult(makeCapitalGains({
    tickers: [makeTickerCapitalGains({ ticker, cump })],
  })));
}

/** Text with non-breaking spaces turned into plain ones. */
const plain = (el: Element | null) => (el?.textContent ?? '').replace(/\u00a0/g, ' ');

/** Cell texts of the row of `name` in the table labelled `tableName`. */
function rowCells(tableName: string, name: string): HTMLElement[] {
  const table = screen.getByRole('table', { name: tableName });
  const row = within(table).getAllByRole('row').find((r) => within(r).queryByText(name)) as HTMLElement;
  return within(row).getAllByRole('cell');
}

const texts = (cells: HTMLElement[]) => cells.map((c) => c.textContent);

/** The detail-card title line of an account. */
function cardTitle(name: string): HTMLElement {
  const titles = Array.from(document.querySelectorAll('.pt-account-title'));
  return titles.find((el) => el.querySelector('.pt-bold')?.textContent === name) as HTMLElement;
}

/** A position of the Degiro account, with whatever overrides a test needs. */
function degiroWith(...positions: ReturnType<typeof makeAccountPosition>[]) {
  return { ...mockAccountSummary, positions };
}

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

describe('AccountsSummaryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCapitalGains.mockReturnValue(queryResult(undefined));
  });

  // ── Loading and errors ────────────────────────────────────────────────────

  it('shows a spinner while loading', () => {
    mockUseAccountsSummary.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<AccountsSummaryPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByText('Comptes')).toBeNull();
  });

  it.each([
    ['the query fails', { data: undefined, isLoading: false, isError: true }],
    ['the query returns no data', queryResult(undefined)],
  ])('shows the loading error when %s', (_label, result) => {
    mockUseAccountsSummary.mockReturnValue(result);
    render(<AccountsSummaryPage />);
    expect(screen.getByText(/Erreur lors du chargement de la synthèse des comptes/i)).toBeInTheDocument();
    expect(screen.queryByText('Comptes')).toBeNull();
  });

  it("requests the portfolio's summary, and each account's own capital gains", () => {
    renderAccounts([mockAccountSummary, mockAccountSummaryNoPositions]);
    expect(mockUseAccountsSummary).toHaveBeenCalledWith('1');
    expect(mockUseCapitalGains).toHaveBeenCalledWith('1', 1);
    expect(mockUseCapitalGains).toHaveBeenCalledWith('1', 3);
  });

  // ── Header, KPI cards and summary table ───────────────────────────────────

  it('renders the title, the sync badge and the KPI totals across every account', () => {
    renderAccounts([mockAccountSummary, mockAccountSummaryNoPositions]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Comptes');
    expect(screen.getByTestId('sync-badge')).toBeInTheDocument();
    expect(screen.getByText('Total portefeuille').parentElement).toHaveTextContent('10500.00 €');
    expect(screen.getByText('Espèces totales').parentElement).toHaveTextContent('1500.00 €');
    expect(screen.getByText('Titres totaux').parentElement).toHaveTextContent('9000.00 €');
  });

  it("renders a summary row per account with its cash, securities, total and share of the total", () => {
    renderAccounts([mockAccountSummary, mockAccountSummaryNoPositions]);
    // 10000 / 10500 = 95.2 %, 500 / 10500 = 4.8 %
    expect(texts(rowCells('Récapitulatif par compte', 'Degiro'))).toEqual([
      'Degiro', '1000.00 €', '9000.00 €', '10000.00 €', '95,2 %',
    ]);
    expect(texts(rowCells('Récapitulatif par compte', 'Revolut'))).toEqual([
      'Revolut', '500.00 €', '0.00 €', '500.00 €', '4,8 %',
    ]);
  });

  it('shows a dash as the share of the total when the grand total is zero', () => {
    renderAccounts([{ ...mockAccountSummary, cash_balance_eur: 0, positions_value_eur: 0, total_eur: 0, positions: [] }]);
    expect(rowCells('Récapitulatif par compte', 'Degiro')[4]).toHaveTextContent(/^—$/);
  });

  it('details the cash per currency once an account holds a non-EUR wallet (#186)', () => {
    const multi = { ...mockAccountSummary, cash_balances: [
      { currency: 'EUR', balance: 784, balance_eur: 784 }, { currency: 'USD', balance: 500, balance_eur: 450 },
    ] };
    renderAccounts([multi]);
    expect(rowCells('Récapitulatif par compte', 'Degiro')[1]).toHaveTextContent('1000.00 €784 EUR · 500 USD');
    expect(plain(cardTitle('Degiro'))).toContain('Espèces : 1000.00 € (784 EUR · 500 USD)');
  });

  it('falls back to the default colour for an account with no stored colour and an unknown name', () => {
    renderAccounts([{ ...mockAccountSummary, name: 'UnknownBroker', color: null }]);
    const swatch = rowCells('Récapitulatif par compte', 'UnknownBroker')[0].querySelector('.pt-swatch');
    expect(swatch).toHaveStyle({ backgroundColor: DEFAULT_SERIES_COLOR });
  });

  // ── Account detail cards ──────────────────────────────────────────────────

  it("titles each account card with its cash, securities and total, and no gain without CUMP", () => {
    renderAccounts([mockAccountSummary]);
    expect(plain(cardTitle('Degiro'))).toBe('DegiroEspèces : 1000.00 € · Titres : 9000.00 € · Total : 10000.00 €');
  });

  it('renders a position row with its quantity, price, native and EUR values, and source', () => {
    renderAccounts([mockAccountSummary]);
    // native value 10 units × 150 USD = 1500 USD; no CUMP → no gain
    expect(texts(rowCells('Positions Degiro', 'Apple')).slice(1)).toEqual([
      'Apple', '10', '150 USD', '1500 USD', '1500.00 €', '—', '—', 'yahoo',
    ]);
  });

  const bond = (currency: string) => degiroWith(makeAccountPosition({
    ticker: 'BOND', product_name: 'Obligation', quantity: 100, last_price: 10, value_eur: 1000, currency,
  }));

  it('shows no native-currency value for a EUR position', () => {
    renderAccounts([bond('EUR')]);
    expect(texts(rowCells('Positions Degiro', 'Obligation')).slice(3, 5)).toEqual(['10 EUR', '—']);
  });

  it('treats a position with no currency as EUR: EUR price and no native value, like a EUR position', () => {
    renderAccounts([bond('')]);
    expect(texts(rowCells('Positions Degiro', 'Obligation')).slice(3, 5)).toEqual(['10 EUR', '—']);
  });

  it('shows "—" for the quantity, price and native value of physical gold, its price date under the EUR value', () => {
    renderAccounts([mockAccountSummaryManualSource]);
    expect(texts(rowCells('Positions auCoffre.com', 'Or physique')).slice(1, 6)).toEqual([
      'Or physique', '—', '—', '—', '25480.50 €02/03/2026',
    ]);
  });

  it('shows the manual price badge for a manually priced position', () => {
    renderAccounts([mockAccountSummaryManualSource]);
    expect(rowCells('Positions auCoffre.com', 'Or physique')[8]).toHaveTextContent('manuel');
  });

  it('says the account holds cash only, with no positions table, when it has no position', () => {
    renderAccounts([mockAccountSummaryNoPositions]);
    expect(screen.getByText(/Aucune position — espèces uniquement/i)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Positions Revolut' })).toBeNull();
  });

  it('clicking a composable ticker opens the composition modal, and closing it clears the state', async () => {
    const user = userEvent.setup();
    renderAccounts([degiroWith({ ...mockAccountSummary.positions[0], instrument_type: 'ETF' })]);

    await user.click(screen.getByText('AAPL'));
    expect(screen.getByTestId('modal')).toBeInTheDocument();

    await user.click(screen.getByTestId('modal-close'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  // ── Stale price badge in the ticker cell ──────────────────────────────────

  it.each([
    ['a price older than 2 days', daysAgo(5), 'yahoo', 'AAPLPrix : 5j'],
    ['a price from yesterday', daysAgo(1), 'yahoo', 'AAPL'],
    ['an unknown price date', null, 'yahoo', 'AAPLPrix inconnu'],
    ['an old manual price', daysAgo(10), 'manual', 'AAPL'],
  ])('ticker cell for %s', (_label, lastPriceDate, source, cellText) => {
    renderAccounts([degiroWith({ ...mockAccountSummary.positions[0], last_price_date: lastPriceDate, last_price_source: source })]);
    expect(rowCells('Positions Degiro', 'Apple')[0].textContent).toBe(cellText);
  });

  // ── Unrealized gains at the account's CUMP ────────────────────────────────

  it.each([
    // value 2000 against 10 × 150
    ['a gain', 200, 150, '+500.00 €', '+33.33 %', ui.text.success],
    // value 500 against 10 × 100
    ['a loss', 50, 100, '-500.00 €', '-50.00 %', ui.text.danger],
    // value 1000 against 10 × 100
    ['no change', 100, 100, '0.00 €', '0.00 %', ui.text.subtle],
  ])('shows %s in the position row and the card title, coloured by its sign', (_label, price, cump, pv, pct, colour) => {
    givenCump('AAPL', cump);
    renderAccounts([degiroWith(makeAccountPosition({
      ticker: 'AAPL', product_name: 'Apple', quantity: 10, last_price: price, value_eur: price * 10, currency: 'USD',
    }))]);
    const [pvCell, pctCell] = rowCells('Positions Degiro', 'Apple').slice(6, 8);
    expect(pvCell.textContent).toBe(pv);
    expect(pctCell.textContent).toBe(pct);
    expect((pvCell.querySelector('span') as HTMLElement).style.color).toBe(colour);
    expect((pctCell.querySelector('span') as HTMLElement).style.color).toBe(colour);
    const titlePv = cardTitle('Degiro').querySelector('.pt-fw-600') as HTMLElement;
    expect(titlePv.textContent).toBe(`PV : ${pv}`);
    expect(titlePv.style.color).toBe(colour);
  });

  it.each([
    ['a fee position', makeAccountPosition({ ticker: 'FRAIS.COURTAGE.EUR', product_name: 'Frais courtage', category: 'Frais', quantity: 1, value_eur: 5 })],
    ['a position with no quantity (no cost basis)', makeAccountPosition({ ticker: 'FRAIS.COURTAGE.EUR', product_name: 'Frais courtage', quantity: 0, value_eur: 0 })],
  ])('shows no gain for %s, nor a gain in the card title', (_label, position) => {
    givenCump('FRAIS.COURTAGE.EUR', 150);
    renderAccounts([degiroWith(position)]);
    expect(texts(rowCells('Positions Degiro', 'Frais courtage').slice(6, 8))).toEqual(['—', '—']);
    expect(plain(cardTitle('Degiro'))).not.toContain('PV :');
  });
});

// ── StalePriceBadge unit tests (imported directly) ──────────────────────────

describe('StalePriceBadge (from AccountsSummaryPage test file)', () => {
  it('renders nothing for source="manual"', () => {
    const { container } = render(<StalePriceBadge lastPriceDate={null} source="manual" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders "Prix inconnu" for null date with non-manual source', () => {
    render(<StalePriceBadge lastPriceDate={null} source="yahoo" />);
    expect(screen.getByText('Prix inconnu')).toBeInTheDocument();
  });

  it('renders nothing for a date 2 days ago (threshold boundary)', () => {
    const { container } = render(<StalePriceBadge lastPriceDate={daysAgo(2)} source="yahoo" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders "Prix : 7j" for a date 7 days ago', () => {
    render(<StalePriceBadge lastPriceDate={daysAgo(7)} source="yahoo" />);
    expect(screen.getByText('Prix : 7j')).toBeInTheDocument();
  });
});
