// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager broker table: what each broker row shows,
 * its sorting, the inline include-fees and sale-rate controls, and the TTF rate card default.
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor as rtlWaitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfIconStubs } from '../../tests/utils/patternfly-mocks';
import apiClient from '../api/client';
import { queryResult } from '../../tests/utils/queries-mock';
import { DEFAULT_SERIES_COLOR } from '../theme/chartPalette';
import {
  apiError,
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
const brokerRow = () => screen.getByTitle('Modifier nom/couleur/portfolios').closest('tr')!;
const cell = (col: keyof typeof COL) => brokerRow().querySelector(`td:nth-child(${COL[col]})`) as HTMLElement;
const renderBroker = (overrides: Record<string, unknown> = {}) => {
  mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, ...overrides }]));
  return render(<GlobalConfigPage />);
};
const saleRateInput = () => within(cell('saleRate')).getByRole('spinbutton') as HTMLInputElement;
const cumpCheckbox = () => within(cell('cump')).getByRole('checkbox') as HTMLInputElement;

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
    ['a multi-tier schedule as its tier count and a 700 EUR example', MOCK_BROKER.commission_schedule, /^2 tranches — ex\. 700/],
    ['a single flat tier as its amount', [{ up_to: null, type: 'flat', value: 2.5 }], /^Fixe 2\.50 €/],
    ['no schedule as —', null, /^—$/],
  ])('the buy commission column summarises %s', (_case, schedule, expected) => {
    renderBroker({ commission_schedule: schedule });
    expect(cell('schedule').textContent).toMatch(expected);
  });

  it.each([
    [true, 'Courtage inclus dans le CUMP'],
    [false, 'Courtage exclu du CUMP'],
  ])('the CUMP checkbox (include_fees_in_cump=%s) is checked accordingly and titled "%s"', (included, title) => {
    renderBroker({ include_fees_in_cump: included });
    expect(cumpCheckbox().checked).toBe(included);
    expect(cumpCheckbox()).toHaveAttribute('title', title);
  });

  it('a sale rate above 0 shows an editable rate with its percentage as title and suffix', () => {
    renderBroker();
    expect(saleRateInput()).toHaveValue(0.005);
    expect(saleRateInput()).toHaveAttribute('title', '0.5% sur les ventes');
    expect(within(cell('saleRate')).getByText('(0.5%)')).toBeInTheDocument();
  });

  it('focusing the sale rate selects its text', () => {
    renderBroker();
    const selectSpy = vi.spyOn(saleRateInput(), 'select');
    fireEvent.focus(saleRateInput());
    expect(selectSpy).toHaveBeenCalled();
  });

  it('a zero sale rate shows "= achat" when the broker has a buy schedule', () => {
    renderBroker({ commission_sale_rate: 0 });
    expect(cell('saleRate')).toHaveTextContent('= achat');
    expect(within(cell('saleRate')).queryByRole('spinbutton')).toBeNull();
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
    expect(within(cell('fx')).getByText('1000€/mois gratuits')).toBeInTheDocument();
    expect(within(cell('fx')).getByText(/au-delà: 1.00%/)).toBeInTheDocument();
    expect(within(cell('fx')).getByText(/week-end: 1.50%/)).toBeInTheDocument();
  });

  it('shows — for FX when monthly_free_eur is null', () => {
    renderBroker({ monthly_free_eur: null });
    expect(cell('fx')).toHaveTextContent(/^—$/);
  });

  it('weekend_rate null does not render weekend-rate row', () => {
    renderBroker({ monthly_free_eur: 500, weekend_rate: null });
    expect(within(cell('fx')).queryByText(/week-end:/)).toBeNull();
    expect(within(cell('fx')).getByText('500€/mois gratuits')).toBeInTheDocument();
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

describe('GlobalConfigPage — CommissionManager inline features', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('the CUMP checkbox sends the inverted include_fees_in_cump flag', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    renderBroker();
    await user.click(cumpCheckbox());
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/include-fees', { include_fees_in_cump: false });
  }, 10000);

  it.each([
    ['the typed rate', '0.006', 0.006],
    ['0 for a cleared field', '', 0],
  ])('editing the sale rate sends %s', async (_case, typed, sent) => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    renderBroker();
    fireEvent.change(saleRateInput(), { target: { value: typed } });
    await rtlWaitFor(() => expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/sale-rate', { commission_sale_rate: sent }));
  }, 10000);

  const changeCump = () => fireEvent.click(cumpCheckbox());
  const changeSaleRate = () => fireEvent.change(saleRateInput(), { target: { value: '0.006' } });

  it.each([
    ['CUMP checkbox', changeCump, 'the API error', apiError('CUMP update error'), 'CUMP update error'],
    ['CUMP checkbox', changeCump, 'a generic message for a non-Error rejection', 'network down', 'Erreur lors de la mise à jour du CUMP'],
    ['sale rate input', changeSaleRate, 'the API error', apiError('Sale rate error'), 'Sale rate error'],
    ['sale rate input', changeSaleRate, 'a generic message for a non-Error rejection', 'network down', 'Erreur lors de la mise à jour du taux de vente'],
  ])('a failed %s update shows %s in an alert', async (_control, change, _case, rejection, expected) => {
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce(rejection);
    renderBroker();
    await act(async () => { change(); });
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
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
