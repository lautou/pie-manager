// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * AccountsSummaryPage sorting: the summary table by every column, and the per-account
 * position tables (one shared sort) by ticker, name, EUR value and unrealized gain.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeAccountPosition, makeAccountSummary, makeCapitalGains, makeTickerCapitalGains } from '../../tests/utils/factories';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@patternfly/react-core', () => pfCoreStubs);

// Th mock behaving like PatternFly's: a new column sorts ascending, the current one toggles.
vi.mock('@patternfly/react-table', () => ({
  ...pfTableStubs,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Th: ({ children, sort }: any) => (
    <th
      data-sortable={sort ? 'true' : undefined}
      onClick={() => {
        if (!sort) return;
        const nextDir = sort.sortBy?.index === sort.columnIndex && sort.sortBy?.direction === 'asc' ? 'desc' : 'asc';
        sort.onSort({} as MouseEvent, sort.columnIndex, nextDir);
      }}
    >
      {children}
    </th>
  ),
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../components/SyncBadge', () => ({
  default: () => <span data-testid="sync-badge" />,
}));

vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatCashBreakdown: () => '',
  formatUnitPrice: (v: number, _c?: string) => `${v} €`,
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatSignedEUR: (val: number) => `${val > 0 ? '+' : ''}${val.toFixed(2)} €`,
  formatPct2: (val: number, withSign?: boolean) => `${withSign && val > 0 ? '+' : ''}${val.toFixed(2)} %`,
  formatNativeCurrency: (val: number, currency: string, maxDecimals = 3) => `${val.toFixed(maxDecimals)} ${currency}`,
}));

const mockUseAccountsSummary = vi.fn();
const mockUseCapitalGains = vi.fn();

vi.mock('../api/queries', () => ({
  useAccountsSummary: (...args: any[]) => mockUseAccountsSummary(...args),
  useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
  useEtfComposition: () => queryResult(undefined),
}));

// Summary figures, chosen so each column orders the accounts differently from the name:
//   name:      Boursorama, Degiro, Fortuneo
//   cash:      Fortuneo 500, Degiro 1000, Boursorama 2000
//   positions: Boursorama 5000, Fortuneo 5500, Degiro 9000
//   total/%:   Fortuneo 6000, Boursorama 7000, Degiro 10000
//
// Degiro positions (CUMP from its own capital gains; NVDA has none):
//   ticker: AAPL, MSFT, NVDA      name: NVDA (Alpha Nvidia), AAPL (Apple), MSFT (Microsoft)
//   value:  AAPL 1000, NVDA 1200, MSFT 1500
//   gain:   NVDA none, AAPL +80 (1000 - 10 × 92), MSFT +100 (1500 - 5 × 280)
//   gain %: NVDA none, MSFT +7.14 %, AAPL +8.70 %
const degiro = makeAccountSummary({
  id: 1, name: 'Degiro', cash_balance_eur: 1000, positions_value_eur: 9000, total_eur: 10000,
  positions: [
    makeAccountPosition({ ticker: 'MSFT', product_name: 'Microsoft', quantity: 5, last_price: 300, value_eur: 1500 }),
    makeAccountPosition({ ticker: 'NVDA', product_name: 'Alpha Nvidia', quantity: 2, last_price: 600, value_eur: 1200 }),
    makeAccountPosition({ ticker: 'AAPL', product_name: 'Apple', quantity: 10, last_price: 100, value_eur: 1000 }),
  ],
});

const boursorama = makeAccountSummary({
  id: 2, name: 'Boursorama', cash_balance_eur: 2000, positions_value_eur: 5000, total_eur: 7000,
  positions: [
    makeAccountPosition({ ticker: 'TSLA', product_name: 'Tesla', quantity: 3, last_price: 200, value_eur: 600 }),
    makeAccountPosition({ ticker: 'AMZN', product_name: 'Amazon', quantity: 3, last_price: 300, value_eur: 900 }),
  ],
});

const fortuneo = makeAccountSummary({
  id: 3, name: 'Fortuneo', cash_balance_eur: 500, positions_value_eur: 5500, total_eur: 6000,
});

const degiroGains = makeCapitalGains({
  tickers: [
    makeTickerCapitalGains({ ticker: 'MSFT', cump: 280 }),
    makeTickerCapitalGains({ ticker: 'AAPL', cump: 92 }),
  ],
});

import AccountsSummaryPage from './AccountsSummaryPage';

/** First-cell texts of a table's body rows. */
function firstColumn(tableName: string): string[] {
  const table = screen.getByRole('table', { name: tableName });
  return within(table).getAllByRole('row').slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].querySelector('strong, a, button')?.textContent
      ?? within(row).getAllByRole('cell')[0].textContent ?? '');
}

const summaryOrder = () => firstColumn('Récapitulatif par compte');
const degiroOrder = () => firstColumn('Positions Degiro');
const boursoramaOrder = () => firstColumn('Positions Boursorama');

function header(tableName: string, label: string): HTMLElement {
  const table = screen.getByRole('table', { name: tableName });
  return within(table).getByRole('columnheader', { name: label });
}

describe('AccountsSummaryPage — sorting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccountsSummary.mockReturnValue(queryResult([degiro, boursorama, fortuneo]));
    mockUseCapitalGains.mockImplementation((_portfolioId: string, accountId: number) =>
      queryResult(accountId === 1 ? degiroGains : undefined));
  });

  it('lists accounts by name and positions by ticker by default', () => {
    render(<AccountsSummaryPage />);
    expect(summaryOrder()).toEqual(['Boursorama', 'Degiro', 'Fortuneo']);
    expect(degiroOrder()).toEqual(['AAPL', 'MSFT', 'NVDA']);
    expect(boursoramaOrder()).toEqual(['AMZN', 'TSLA']);
  });

  it('sorts the summary by account name descending on a click on the current column', async () => {
    const user = userEvent.setup({ delay: null });
    render(<AccountsSummaryPage />);
    await user.click(header('Récapitulatif par compte', 'Compte'));
    expect(summaryOrder()).toEqual(['Fortuneo', 'Degiro', 'Boursorama']);
  });

  it.each([
    ['Espèces', ['Fortuneo', 'Degiro', 'Boursorama']],
    ['Titres', ['Boursorama', 'Fortuneo', 'Degiro']],
    ['Total', ['Fortuneo', 'Boursorama', 'Degiro']],
    ['% du total', ['Fortuneo', 'Boursorama', 'Degiro']],
  ])('sorts the summary by %s ascending, then descending', async (label, ascending) => {
    const user = userEvent.setup({ delay: null });
    render(<AccountsSummaryPage />);
    await user.click(header('Récapitulatif par compte', label));
    expect(summaryOrder()).toEqual(ascending);
    await user.click(header('Récapitulatif par compte', label));
    expect(summaryOrder()).toEqual([...ascending].reverse());
  });

  it('sorts the positions by ticker descending on a click on the current column', async () => {
    const user = userEvent.setup({ delay: null });
    render(<AccountsSummaryPage />);
    await user.click(header('Positions Degiro', 'Ticker'));
    expect(degiroOrder()).toEqual(['NVDA', 'MSFT', 'AAPL']);
  });

  it.each([
    ['Nom', ['NVDA', 'AAPL', 'MSFT']],
    ['Valeur EUR', ['AAPL', 'NVDA', 'MSFT']],
    // a position with no gain sorts below every other
    ['PV latente', ['NVDA', 'AAPL', 'MSFT']],
    ['PV %', ['NVDA', 'MSFT', 'AAPL']],
  ])('sorts the positions by %s ascending, then descending', async (label, ascending) => {
    const user = userEvent.setup({ delay: null });
    render(<AccountsSummaryPage />);
    await user.click(header('Positions Degiro', label));
    expect(degiroOrder()).toEqual(ascending);
    await user.click(header('Positions Degiro', label));
    expect(degiroOrder()).toEqual([...ascending].reverse());
  });

  it('applies a position sort chosen in one account to every account', async () => {
    const user = userEvent.setup({ delay: null });
    render(<AccountsSummaryPage />);
    await user.click(header('Positions Degiro', 'Valeur EUR'));
    await user.click(header('Positions Degiro', 'Valeur EUR'));
    // Boursorama: AMZN 900, TSLA 600 → descending
    expect(boursoramaOrder()).toEqual(['AMZN', 'TSLA']);
    await user.click(header('Positions Boursorama', 'Nom'));
    expect(degiroOrder()).toEqual(['NVDA', 'AAPL', 'MSFT']);
  });

  it.each(['Quantité', 'Dernier prix', 'Valeur devise', 'Source'])(
    'the %s position column is not sortable: clicking it keeps the order',
    async (label) => {
      const user = userEvent.setup({ delay: null });
      render(<AccountsSummaryPage />);
      const th = header('Positions Degiro', label);
      expect(th).not.toHaveAttribute('data-sortable');
      await user.click(th);
      expect(degiroOrder()).toEqual(['AAPL', 'MSFT', 'NVDA']);
    },
  );
});
