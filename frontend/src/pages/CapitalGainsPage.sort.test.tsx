// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for CapitalGainsPage: sorting the summary and disposal history tables by every column.
 *
 * The Th mock flips the direction on a click on the sorted column and sorts any other column
 * descending first, so each test checks the row order after one (or two) header clicks.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeCapitalGains, makeTickerCapitalGains } from '../../tests/utils/factories';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
}));

vi.mock('@patternfly/react-core', () => pfCoreStubs);

// Th mock that fires sort.onSort toggling between asc and desc on repeated clicks
vi.mock('@patternfly/react-table', () => ({
  ...pfTableStubs,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Th: ({ children, sort }: any) => (
    <th
      data-col-index={sort?.columnIndex}
      onClick={() => {
        if (sort?.onSort) {
          const currentDir = sort.sortBy?.index === sort.columnIndex ? sort.sortBy?.direction : 'asc';
          const nextDir = currentDir === 'asc' ? 'desc' : 'asc';
          sort.onSort({} as MouseEvent, sort.columnIndex, nextDir);
        }
      }}
    >
      {children}
    </th>
  ),
}));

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

const mockUseCapitalGains = vi.fn();
vi.mock('../api/queries', () => ({
  useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
}));

const event = (ticker: string, date: string, qty_sold: number, cump_at_sell: number, sell_price_eur: number, realized_pv: number) =>
  ({ date, ticker, product_name: `Product ${ticker}`, qty_sold, cump_at_sell, sell_price_eur, realized_pv, account_id: 1 });

// Three tickers whose order differs from column to column. Ticker ascending (the default) is
// AAA, BBB, CCC; each comment gives the descending order of a column.
const mockData = makeCapitalGains({
  tickers: [
    makeTickerCapitalGains({
      ticker: 'AAA', product_name: 'Product AAA', qty_held: 1, cump: 200, current_value_eur: 100,
      cost_basis_eur: 100, unrealized_pv: 40, realized_pv_total: 50,
      events: [event('AAA', '2024-03-10', 5, 135, 950, 95)],
    }),
    makeTickerCapitalGains({
      ticker: 'BBB', product_name: 'Product BBB', qty_held: 1, cump: 100, current_value_eur: 300,
      cost_basis_eur: 300, unrealized_pv: 60, realized_pv_total: 1,
      events: [event('BBB', '2024-06-15', 3, 290, 900, 80)],
    }),
    makeTickerCapitalGains({
      ticker: 'CCC', product_name: 'Product CCC', qty_held: 1, cump: 300, current_value_eur: 200,
      cost_basis_eur: 200, unrealized_pv: -5, realized_pv_total: 70,
      events: [event('CCC', '2024-01-05', 8, 200, 600, 90)],
    }),
  ],
});

import CapitalGainsPage from './CapitalGainsPage';

/** The ticker column of a table's body rows, in display order. */
function tickerOrder(tableName: string, tickerCol: number): string[] {
  const table = screen.getByRole('table', { name: tableName });
  return within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[tickerCol].textContent!);
}

/** Clicks the header of column `col` of a table `times` times. */
async function clickHeader(user: ReturnType<typeof userEvent.setup>, tableName: string, col: number, times = 1) {
  const table = screen.getByRole('table', { name: tableName });
  const th = table.querySelector(`th[data-col-index="${col}"]`) as HTMLElement;
  expect(th).toBeInTheDocument();
  for (let i = 0; i < times; i++) await user.click(th);
}

const SUMMARY = 'Récapitulatif par titre';
const HISTORY = 'Historique des cessions';

describe('CapitalGainsPage — sorting the summary and history tables by every column', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCapitalGains.mockReturnValue(queryResult(mockData));
  });

  it('lists the summary by ticker ascending and the history by date descending by default', () => {
    render(<CapitalGainsPage />);
    expect(tickerOrder(SUMMARY, 0)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(tickerOrder(HISTORY, 1)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it.each([
    [0, 'Ticker', ['CCC', 'BBB', 'AAA']],
    [1, 'Nom (sorts like the ticker)', ['CCC', 'BBB', 'AAA']],
    [2, 'CUMP', ['CCC', 'AAA', 'BBB']],
    [3, 'Valeur actuelle', ['BBB', 'CCC', 'AAA']],
    [4, 'Coût de revient', ['BBB', 'CCC', 'AAA']],
    [5, 'PV latente', ['BBB', 'AAA', 'CCC']],
    // 40/100 = 40 %, 60/300 = 20 %, -5/200 = -2.5 %
    [6, 'PV latente %', ['AAA', 'BBB', 'CCC']],
    [7, 'PV réalisée', ['CCC', 'AAA', 'BBB']],
    // 90, 65, 61
    [8, 'PV globale', ['AAA', 'CCC', 'BBB']],
  ])('sorts the summary table by column %i (%s)', async (col, _label, expected) => {
    const user = userEvent.setup({ delay: null });
    render(<CapitalGainsPage />);
    await clickHeader(user, SUMMARY, col);
    expect(tickerOrder(SUMMARY, 0)).toEqual(expected);
  });

  it.each([
    [1, 'Ticker', ['CCC', 'BBB', 'AAA']],
    [2, 'Nom (sorts like the ticker)', ['CCC', 'BBB', 'AAA']],
    [3, 'Qté vendue', ['CCC', 'AAA', 'BBB']],
    [4, 'CUMP à la vente', ['BBB', 'CCC', 'AAA']],
    [5, 'Prix de cession', ['AAA', 'BBB', 'CCC']],
    [6, 'PV réalisée', ['AAA', 'CCC', 'BBB']],
  ])('sorts the history table by column %i (%s)', async (col, _label, expected) => {
    const user = userEvent.setup({ delay: null });
    render(<CapitalGainsPage />);
    await clickHeader(user, HISTORY, col);
    expect(tickerOrder(HISTORY, 1)).toEqual(expected);
  });

  it('sorts the history table by date ascending, then descending again', async () => {
    const user = userEvent.setup({ delay: null });
    render(<CapitalGainsPage />);
    await clickHeader(user, HISTORY, 0);
    expect(tickerOrder(HISTORY, 1)).toEqual(['CCC', 'AAA', 'BBB']);
    await clickHeader(user, HISTORY, 0);
    expect(tickerOrder(HISTORY, 1)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('sorts a ticker with zero cost basis as a 0 % unrealized gain', async () => {
    mockUseCapitalGains.mockReturnValue(queryResult(makeCapitalGains({
      tickers: [
        makeTickerCapitalGains({ ticker: 'AAA', qty_held: 10, cost_basis_eur: 1000, unrealized_pv: -100 }),
        makeTickerCapitalGains({ ticker: 'BBB', qty_held: 0, cost_basis_eur: 0, unrealized_pv: 50, realized_pv_total: 100 }),
        makeTickerCapitalGains({ ticker: 'CCC', qty_held: 10, cost_basis_eur: 1000, unrealized_pv: 200 }),
      ],
    })));
    const user = userEvent.setup({ delay: null });
    render(<CapitalGainsPage />);
    // CCC 20 %, BBB 0 % (no cost basis, even with a 50 € gain), AAA -10 %
    await clickHeader(user, SUMMARY, 6);
    expect(tickerOrder(SUMMARY, 0)).toEqual(['CCC', 'BBB', 'AAA']);
  });
});
