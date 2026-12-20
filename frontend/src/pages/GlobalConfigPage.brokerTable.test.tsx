// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager broker table: what each broker row shows,
 * its sorting, and the TTF rate card default. Its trading settings popup is tested in
 * GlobalConfigPage.tradingSettings.test.tsx and GlobalConfigPage.allowedTickers.test.tsx.
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { DEFAULT_SERIES_COLOR } from '../theme/chartPalette';
import {
  MOCK_BROKER,
  globalConfigPfCoreMock,
  globalConfigRouterMock,
  reactQueryClientMock,
  setupBrokerHookMocks,
} from '../../tests/utils/global-config-broker-mocks';

vi.mock('react-router-dom', () => globalConfigRouterMock);
vi.mock('@tanstack/react-query', () => reactQueryClientMock);
vi.mock('@patternfly/react-core', () => globalConfigPfCoreMock);
vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../utils/commission', () => ({
  computeCommission: vi.fn().mockReturnValue(3.5),
}));

vi.mock('../api/queries', async (importOriginal) =>
  (await import('../../tests/utils/queries-mock')).createGlobalConfigQueriesMock(await importOriginal()));

// The hooks the page reads, configured per test (shared mock: tests/utils/queries-mock.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queriesMock = vi.mocked(await import('../api/queries')) as any;
const mockUseSystemSetting = queriesMock.useSystemSetting;
const mockUseAllAccounts = queriesMock.useAllBrokers;
const setupBrokerMocks = () => setupBrokerHookMocks(queriesMock);

import GlobalConfigPage from './GlobalConfigPage';

/** The broker row's cells, by column position in the broker table. */
const COL = { dot: 1, name: 2, currency: 3, schedule: 5, saleRate: 6, cump: 7, allowed: 8, fx: 9 } as const;
const brokerRow = () => screen.getByTitle('Modifier le broker et ses paramètres de trading').closest('tr')!;
const cell = (col: keyof typeof COL) => brokerRow().querySelector(`td:nth-child(${COL[col]})`) as HTMLElement;
const renderBroker = (overrides: Record<string, unknown> = {}) => {
  mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, ...overrides }]));
  return render(<GlobalConfigPage />);
};

describe('GlobalConfigPage — CommissionManager broker display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('renders the broker\'s name, currency and colour dot in its row', () => {
    renderBroker();
    expect(cell('name')).toHaveTextContent('Degiro');
    expect(cell('currency')).toHaveTextContent('EUR');
    expect(cell('dot').querySelector('.gc-dot')).toHaveStyle({ backgroundColor: '#ff0000' });
  });

  it('a broker with no colour gets the default series colour dot', () => {
    renderBroker({ color: null });
    expect(cell('dot').querySelector('.gc-dot')).toHaveStyle({ backgroundColor: DEFAULT_SERIES_COLOR });
  });

  it.each([
    ['a multi-tier schedule as its tier count and a 700 EUR example', MOCK_BROKER.commission_schedule, /^2 tranches — ex\. 700\s€ → \d+,\d{2}\s€$/],
    ['a single flat tier as its amount', [{ up_to: null, type: 'flat', value: 2.5 }], /^Fixe 2,50\s€$/],
    ['no schedule as —', null, /^—$/],
  ])('the buy commission column summarises %s', (_case, schedule, expected) => {
    renderBroker({ commission_schedule: schedule });
    expect(cell('schedule').textContent).toMatch(expected);
  });

  it.each([
    [true, '✓'],
    [false, ''],
  ])('the CUMP column (include_fees_in_cump=%s) shows "%s"', (included, expected) => {
    renderBroker({ include_fees_in_cump: included });
    expect(cell('cump').textContent).toBe(expected);
  });

  it('a sale rate above 0 shows as a percentage', () => {
    renderBroker();
    expect(cell('saleRate')).toHaveTextContent(/^0,50 %$/);
  });

  it('a zero sale rate shows "= achat" when the broker has a buy schedule', () => {
    renderBroker({ commission_sale_rate: 0 });
    expect(cell('saleRate')).toHaveTextContent('= achat');
  });

  it('a zero sale rate shows — when the broker has no schedule', () => {
    renderBroker({ commission_schedule: null, commission_sale_rate: 0 });
    expect(cell('saleRate')).toHaveTextContent(/^—$/);
  });

  it.each([
    [['AAPL'], '1 produit'],
    [['AAPL', 'OR'], '2 produits'],
    [null, 'Tous'],
  ])('allowed_tickers %j shows "%s"', (allowed, expected) => {
    renderBroker({ allowed_tickers: allowed });
    expect(cell('allowed')).toHaveTextContent(new RegExp(`^${expected}$`));
  });

  it('shows the FX commission: free monthly amount, rate above it and weekend rate', () => {
    renderBroker();
    expect(within(cell('fx')).getByText(/^1\s000\s€\/mois gratuits$/)).toBeInTheDocument();
    expect(within(cell('fx')).getByText('au-delà : 1,00 %')).toBeInTheDocument();
    expect(within(cell('fx')).getByText('week-end : 1,50 %')).toBeInTheDocument();
  });

  it('shows — for FX when monthly_free_eur is null', () => {
    renderBroker({ monthly_free_eur: null });
    expect(cell('fx')).toHaveTextContent(/^—$/);
  });

  it('weekend_rate null does not render weekend-rate row', () => {
    renderBroker({ monthly_free_eur: 500, weekend_rate: null });
    expect(within(cell('fx')).queryByText(/week-end :/)).toBeNull();
    expect(within(cell('fx')).getByText(/^500\s€\/mois gratuits$/)).toBeInTheDocument();
  });

  it('the broker table is sorted by name, and clicking its header reverses the order', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([
      { ...MOCK_BROKER, id: 1, name: 'Beta' },
      { ...MOCK_BROKER, id: 2, name: 'Alpha' },
    ]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const nameTh = screen.getByRole('columnheader', { name: /^Broker/ });
    const table = nameTh.closest('table') as HTMLElement;
    const names = () => within(table).getAllByText(/^(Alpha|Beta)$/).map(el => el.textContent);
    expect(names()).toEqual(['Alpha', 'Beta']);
    await user.click(nameTh);
    expect(names()).toEqual(['Beta', 'Alpha']);
  }, 10000);
});

describe('GlobalConfigPage — TTF rate setting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['a stored rate shows it as a percentage', { value: '0.006' }, 0.6],
    ['no stored value keeps the 0.40% default', undefined, 0.4],
  ])('%s', (_case, setting, expected) => {
    mockUseSystemSetting.mockReturnValue({ data: setting, isError: false });
    render(<GlobalConfigPage />);
    expect(document.querySelector('input.gc-ttf-input')).toHaveValue(expected);
  });
});
