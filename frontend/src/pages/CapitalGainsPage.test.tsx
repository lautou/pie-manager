// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PVPage (Plus-values / Capital Gains)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeTickerCapitalGains } from '../../tests/utils/factories';

// Mock react-router-dom
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
}));

// Mock PatternFly core
vi.mock('@patternfly/react-core', () => pfCoreStubs);

vi.mock('@patternfly/react-table', () => pfTableStubs);

// Mock format utils
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatSignedEUR: (val: number) => `${val > 0 ? '+' : ''}${val.toFixed(2)} €`,
  formatPct1: (val: number, withSign?: boolean) => `${withSign && val > 0 ? '+' : ''}${val.toFixed(1)} %`,
  formatDate: (iso: string) => {
    if (!iso || iso.length < 10) return iso;
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  },
}));

// Mock useCapitalGains hook
const mockUseCapitalGains = vi.fn();
vi.mock('../api/queries', () => ({
  useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
}));

const mockCapitalGainsData = {
  portfolio_id: 1,
  tickers: [
    {
      ticker: 'AAPL',
      product_name: 'Apple Inc',
      cump: 140.0,
      qty_held: 10,
      cost_basis_eur: 1400,
      current_value_eur: 1500,
      unrealized_pv: 100,
      realized_pv_total: 50,
      events: [
        {
          date: '2024-06-15',
          ticker: 'AAPL',
          product_name: 'Apple Inc',
          qty_sold: 5,
          cump_at_sell: 135.0,
          sell_price_eur: 750,
          realized_pv: 50,
          account_id: 1,
        },
      ],
    },
    {
      ticker: 'MSFT',
      product_name: 'Microsoft Corp',
      cump: 280.0,
      qty_held: 0,  // no open position
      cost_basis_eur: 0,
      current_value_eur: 0,
      unrealized_pv: 0,
      realized_pv_total: -30,  // realized loss
      events: [
        {
          date: '2024-03-10',
          ticker: 'MSFT',
          product_name: 'Microsoft Corp',
          qty_sold: 2,
          cump_at_sell: 290.0,
          sell_price_eur: 560,
          realized_pv: -30,
          account_id: 1,
        },
      ],
    },
  ],
  total_unrealized_pv: 100,
  total_realized_pv: 20,
  total_pv: 120,
};

import CapitalGainsPage from './CapitalGainsPage';
import { ui } from '../theme/uiColors';

type CapitalGainsData = typeof mockCapitalGainsData;

function renderWith(data: unknown = mockCapitalGainsData) {
  mockUseCapitalGains.mockReturnValue(queryResult(data));
  render(<CapitalGainsPage />);
}

/** Body rows of a table, each as its list of cell texts. */
function rowsOf(tableName: string): string[][] {
  const table = screen.getByRole('table', { name: tableName });
  return within(table).getAllByRole('row').slice(1)
    .map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent ?? ''));
}

const summaryRows = () => rowsOf('Récapitulatif par titre');
const historyRows = () => rowsOf('Historique des cessions');

/** The KPI card whose title is `title` (title and body share the card element). */
function kpiCard(title: string): HTMLElement {
  return screen.getByText(title).parentElement as HTMLElement;
}

/** The large figure of a KPI card. */
function kpiValue(title: string): HTMLElement {
  return kpiCard(title).querySelector('.pt-kpi-large') as HTMLElement;
}

function withTotals(totals: Partial<CapitalGainsData>): CapitalGainsData {
  return { ...mockCapitalGainsData, ...totals };
}

describe('CapitalGainsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Loading and error states ──────────────────────────────────────────────

  it('shows a spinner while loading', () => {
    mockUseCapitalGains.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<CapitalGainsPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByText('Plus-values')).toBeNull();
  });

  it.each([
    ['the query fails', { data: undefined, isLoading: false, isError: true }],
    ['the query returns no data', queryResult(undefined)],
  ])('shows the loading error when %s', (_label, result) => {
    mockUseCapitalGains.mockReturnValue(result);
    render(<CapitalGainsPage />);
    expect(screen.getByText(/Erreur lors du chargement des plus-values/i)).toBeInTheDocument();
    expect(screen.queryByText('Plus-values')).toBeNull();
  });

  it('requests the capital gains of the portfolio in the URL', () => {
    renderWith();
    expect(mockUseCapitalGains).toHaveBeenCalledWith('1');
  });

  // ── Page layout ───────────────────────────────────────────────────────────

  it('renders the page title and both section titles', () => {
    renderWith();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Plus-values');
    expect(screen.getByText('Récapitulatif par titre')).toBeInTheDocument();
    expect(screen.getByText('Historique des cessions')).toBeInTheDocument();
  });

  // ── Section A — Summary table ─────────────────────────────────────────────

  it('renders the summary table header columns in order', () => {
    renderWith();
    const table = screen.getByRole('table', { name: 'Récapitulatif par titre' });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Ticker', 'Nom', 'CUMP', 'Valeur actuelle', 'Coût de revient',
      'PV latente', 'PV latente %', 'PV réalisée', 'PV globale',
    ]);
  });

  it('lists tickers with an open position or a realized gain, and hides the others', () => {
    renderWith({
      ...mockCapitalGainsData,
      tickers: [
        ...mockCapitalGainsData.tickers,
        makeTickerCapitalGains({ ticker: 'ZZZZ', product_name: 'Zero ticker', qty_held: 0, realized_pv_total: 0 }),
      ],
    });
    // AAPL: open position; MSFT: no position but a realized loss; ZZZZ: neither
    expect(summaryRows().map((row) => row[0])).toEqual(['AAPL', 'MSFT']);
    expect(screen.queryByText('ZZZZ')).toBeNull();
  });

  it('renders each ticker row with its figures, signed gains and gain ratio', () => {
    renderWith();
    expect(summaryRows()).toEqual([
      // unrealized 100 / cost 1400 = 7.1 %; net = 100 + 50
      ['AAPL', 'Apple Inc', '140.00 €', '1500.00 €', '1400.00 €', '+100.00 €', '+7.1 %', '+50.00 €', '+150.00 €'],
      // no cost basis → no ratio; net = 0 - 30
      ['MSFT', 'Microsoft Corp', '280.00 €', '0.00 €', '0.00 €', '0.00 €', '—', '-30.00 €', '-30.00 €'],
    ]);
  });

  it('shows "Aucune position ni cession" when no ticker is visible', () => {
    renderWith({ ...mockCapitalGainsData, tickers: [] });
    expect(screen.getByText(/Aucune position ni cession/i)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Récapitulatif par titre' })).toBeNull();
  });

  // ── Section B — KPI cards ─────────────────────────────────────────────────

  it('renders exactly the two KPI cards, unrealized and realized', () => {
    renderWith();
    expect(screen.getByText('PV latente totale')).toBeInTheDocument();
    expect(screen.getByText('PV réalisée totale')).toBeInTheDocument();
    expect(screen.queryByText('PV nette totale')).toBeNull();
  });

  it('shows the signed totals, the gain ratio on the visible cost basis and the earliest disposal date', () => {
    renderWith({
      ...mockCapitalGainsData,
      tickers: [
        ...mockCapitalGainsData.tickers,
        // hidden (no position, no realized gain): its cost basis stays out of the ratio
        makeTickerCapitalGains({ ticker: 'ZZZZ', qty_held: 0, realized_pv_total: 0, cost_basis_eur: 1000 }),
      ],
    });
    expect(kpiValue('PV latente totale')).toHaveTextContent(/^\+100\.00 €$/);
    // total_unrealized_pv 100 / visible cost basis 1400 = 7.1 % (4.2 % if ZZZZ counted)
    expect(kpiCard('PV latente totale')).toHaveTextContent('+7.1 % sur coût de revient');
    expect(kpiValue('PV réalisée totale')).toHaveTextContent(/^\+20\.00 €$/);
    // MSFT sold on 2024-03-10, before AAPL's 2024-06-15
    expect(kpiCard('PV réalisée totale')).toHaveTextContent('Depuis le 10/03/2024');
  });

  it.each([
    ['negative', -500, -200, '-500.00 €', '-200.00 €', ui.text.danger],
    ['zero', 0, 0, '0.00 €', '0.00 €', ui.text.subtle],
    ['positive', 100, 20, '+100.00 €', '+20.00 €', ui.text.success],
  ])('KPI totals: a %s total gets the matching sign and colour', (_label, unrealized, realized, unrealizedText, realizedText, colour) => {
    renderWith(withTotals({ total_unrealized_pv: unrealized, total_realized_pv: realized }));
    expect(kpiValue('PV latente totale').textContent).toBe(unrealizedText);
    expect(kpiValue('PV réalisée totale').textContent).toBe(realizedText);
    expect(kpiValue('PV latente totale').style.color).toBe(colour);
    expect(kpiValue('PV réalisée totale').style.color).toBe(colour);
  });

  it('omits the gain ratio when the visible tickers have no cost basis', () => {
    renderWith({
      ...mockCapitalGainsData,
      tickers: [mockCapitalGainsData.tickers[1]],
    });
    expect(kpiCard('PV latente totale')).not.toHaveTextContent('sur coût de revient');
  });

  it('omits the "Depuis le" date when no sell event exists', () => {
    renderWith({
      ...mockCapitalGainsData,
      tickers: mockCapitalGainsData.tickers.map((t) => ({ ...t, events: [] })),
    });
    expect(kpiCard('PV réalisée totale')).not.toHaveTextContent('Depuis le');
  });

  // ── Section C — Disposal history ──────────────────────────────────────────

  it('renders the history table header columns in order', () => {
    renderWith();
    const table = screen.getByRole('table', { name: 'Historique des cessions' });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Date', 'Ticker', 'Nom produit', 'Qté vendue', 'CUMP à la vente', 'Prix de cession', 'PV réalisée',
    ]);
  });

  it('lists every sell event, latest first, with its signed realized gain', () => {
    renderWith();
    expect(historyRows()).toEqual([
      ['15/06/2024', 'AAPL', 'Apple Inc', '5', '135.00 €', '750.00 €', '+50.00 €'],
      ['10/03/2024', 'MSFT', 'Microsoft Corp', '2', '290.00 €', '560.00 €', '-30.00 €'],
    ]);
  });

  it('shows "Aucune cession enregistrée" when no event exists', () => {
    renderWith({
      ...mockCapitalGainsData,
      tickers: [{ ...mockCapitalGainsData.tickers[0], events: [] }],
    });
    expect(screen.getByText(/Aucune cession enregistrée/i)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Historique des cessions' })).toBeNull();
  });
});
