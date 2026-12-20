// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the broker popup's trading settings: its Commission tab (tier
 * grid, sale rate, fees in the average cost), its Change FX tab, and saving only what changed.
 * The General tab and creating a broker live in GlobalConfigPage.brokerCrud.test.tsx, the
 * Produits tab in GlobalConfigPage.allowedTickers.test.tsx.
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfIconStubs } from '../../tests/utils/patternfly-mocks';
import apiClient from '../api/client';
import { queryResult } from '../../tests/utils/queries-mock';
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
const mockUseAllAccounts = queriesMock.useAllBrokers;

import GlobalConfigPage from './GlobalConfigPage';

type User = ReturnType<typeof userEvent.setup>;

const popup = () =>
  (document.querySelector('[data-testid="tabs"]')?.closest('[data-testid="modal"]') ?? null) as HTMLElement | null;
// A tab holding an unsaved change carries a trailing dot.
const tab = (name: string) => within(popup()!).getByRole('button', { name: new RegExp(`^${name}`) });
const tierRows = () => Array.from(popup()!.querySelectorAll('tbody .gc-tier-row')) as HTMLElement[];
const tierInputs = (row: HTMLElement) => row.querySelectorAll('input, select') as NodeListOf<HTMLInputElement>;
const tierValues = () => tierRows().map(row => Array.from(tierInputs(row)).map(el => el.value));
const saleRateInput = () => within(popup()!).getByLabelText(/Commission de vente/) as HTMLInputElement;
const cumpCheckbox = () => within(popup()!).getByRole('checkbox') as HTMLInputElement;
const fxInputs = () =>
  within(popup()!.querySelector('.gc-fx-editor') as HTMLElement).getAllByRole('spinbutton') as HTMLInputElement[];

/** Opens the broker's popup with its ✏️ button, then its Commission tab. */
const openOnCommission = async (user: User) => {
  await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));
  await user.click(tab('Commission'));
};
const openPopup = async (overrides: Record<string, unknown> = {}) => {
  mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, ...overrides }]));
  const user = userEvent.setup({ delay: null });
  render(<GlobalConfigPage />);
  await openOnCommission(user);
  return user;
};
const save = (user: User) => user.click(within(popup()!).getByRole('button', { name: 'Enregistrer' }));
const mockPut = () => vi.spyOn(apiClient, 'put').mockResolvedValue({ data: {} } as any);
const typeInto = async (user: User, input: HTMLInputElement, value: string) => {
  await user.clear(input);
  if (value) await user.type(input, value);
};
const MOCK_SCHEDULE_ROWS = [['1000', 'flat', '2'], ['', 'percent', '0.1']];

beforeEach(() => {
  vi.clearAllMocks();
  setupBrokerHookMocks(queriesMock);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('GlobalConfigPage — broker popup trading settings: tabs, closing, saving', () => {
  it('the popup\'s Commission tab shows the broker\'s tiers', async () => {
    await openPopup();
    expect(within(popup()!).getByText('Modifier le broker — Degiro')).toBeInTheDocument();
    expect(screen.getByTestId('tabs')).toHaveAttribute('data-active-key', 'commission');
    expect(tierValues()).toEqual(MOCK_SCHEDULE_ROWS);
  }, 10000);

  it('saving with nothing changed sends no request and closes the popup', async () => {
    const putSpy = mockPut();
    const user = await openPopup();
    await save(user);
    await waitFor(() => expect(popup()).toBeNull());
    expect(putSpy).not.toHaveBeenCalled();
  }, 10000);

  it('switching tabs keeps what was typed, and Save sends each changed setting once', async () => {
    const putSpy = mockPut();
    const user = await openPopup();
    await user.click(cumpCheckbox());
    await user.click(tab('Change FX'));
    await typeInto(user, fxInputs()[0], '2000');
    await user.click(tab('Commission'));
    expect(cumpCheckbox().checked).toBe(false);
    await save(user);
    await waitFor(() => expect(popup()).toBeNull());
    expect(putSpy.mock.calls).toEqual([
      ['/api/brokers/1/include-fees', { include_fees_in_cump: false }],
      ['/api/brokers/1/fx-commission', { monthly_free_eur: 2000, above_monthly_rate: 0.01, weekend_rate: 0.015 }],
    ]);
  }, 10000);

  it.each(['Annuler', 'Close modal'])('"%s" closes the popup without saving, and it reopens on General with the broker\'s values', async (button) => {
    const putSpy = vi.spyOn(apiClient, 'put');
    const user = await openPopup();
    await user.click(cumpCheckbox());
    await user.click(tab('Change FX'));
    await user.click(within(popup()!).getByRole('button', { name: button }));
    expect(popup()).toBeNull();
    expect(putSpy).not.toHaveBeenCalled();
    await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));
    expect(screen.getByTestId('tabs')).toHaveAttribute('data-active-key', 'general');
    await user.click(tab('Commission'));
    expect(cumpCheckbox().checked).toBe(true);
  }, 10000);

  it.each([
    ['the API error', apiError('Bad data'), 'Bad data'],
    ['"Valeur invalide" for a rejection with no detail', { code: 42 }, 'Valeur invalide'],
  ])('a failed save shows %s, keeps the popup open and stops there', async (_case, rejection, expected) => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(rejection);
    const user = await openPopup();
    await user.click(within(tierRows()[0]).getByText('×'));
    await user.click(cumpCheckbox());
    await save(user);
    expect(await within(popup()!).findByRole('alert')).toHaveTextContent(expected);
    expect(putSpy).toHaveBeenCalledTimes(1);
  }, 10000);

  it('saving again after a failure sends the settings again, then closes the popup', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Busy')).mockResolvedValue({ data: {} } as any);
    const user = await openPopup();
    await user.click(cumpCheckbox());
    await save(user);
    await within(popup()!).findByText('Busy');
    await save(user);
    await waitFor(() => expect(popup()).toBeNull());
    expect(putSpy).toHaveBeenCalledTimes(2);
  }, 10000);
});

describe('GlobalConfigPage — broker popup: Commission tab', () => {
  it('shows one row per tier, with its unit', async () => {
    await openPopup();
    expect(within(popup()!).getByText("Jusqu'à (€)")).toBeInTheDocument();
    expect(tierRows().map(row => row.querySelector('.gc-tier-unit')!.textContent)).toEqual(['€', '%']);
  }, 10000);

  it('the × button deletes its tier row', async () => {
    const user = await openPopup();
    await user.click(within(tierRows()[0]).getByText('×'));
    expect(tierValues()).toEqual([MOCK_SCHEDULE_ROWS[1]]);
  }, 10000);

  it('"+ Ajouter une tranche" appends an empty flat tier', async () => {
    const user = await openPopup();
    await user.click(within(popup()!).getByText('+ Ajouter une tranche'));
    expect(tierValues()).toEqual([...MOCK_SCHEDULE_ROWS, ['', 'flat', '']]);
  }, 10000);

  it.each([[[]], [null]])('a schedule of %j shows the "Grille vide" message and no tier', async (schedule) => {
    await openPopup({ commission_schedule: schedule });
    expect(within(popup()!).getByText(/Grille vide → commission = 0/i)).toBeInTheDocument();
    expect(tierRows()).toHaveLength(0);
  }, 10000);

  it('editing a tier\'s threshold, type and amount sends them, a percent as a fraction', async () => {
    const putSpy = mockPut();
    const user = await openPopup();
    const [upTo, type, value] = Array.from(tierInputs(tierRows()[0]));
    fireEvent.change(upTo, { target: { value: '500' } });
    await user.selectOptions(type, 'percent');
    fireEvent.change(value, { target: { value: '0.2' } });
    expect(tierRows()[0].querySelector('.gc-tier-unit')).toHaveTextContent('%');
    await save(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/commission', {
      commission_schedule: [{ up_to: 500, type: 'percent', value: 0.002 }, { up_to: null, type: 'percent', value: 0.001 }],
    });
  }, 10000);

  it.each([
    ['a rate above 0 in %', 0.005, '0.50'],
    ['0 as an empty field', 0, ''],
  ])('the sale rate shows %s', async (_case, rate, expected) => {
    await openPopup({ commission_sale_rate: rate });
    expect(saleRateInput()).toHaveDisplayValue(expected);
  }, 10000);

  it.each([
    ['the typed % as a fraction', '0.6', 0.006],
    ['0 for a cleared field', '', 0],
  ])('saving the sale rate sends %s', async (_case, typed, sent) => {
    const putSpy = mockPut();
    const user = await openPopup();
    await typeInto(user, saleRateInput(), typed);
    await save(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/sale-rate', { commission_sale_rate: sent });
  }, 10000);

  it('a sale rate can be set on a broker that had none', async () => {
    const putSpy = mockPut();
    const user = await openPopup({ commission_sale_rate: 0 });
    await user.type(saleRateInput(), '0.25');
    await save(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/sale-rate', { commission_sale_rate: 0.0025 });
  }, 10000);

  it.each([
    ['sale rate', (user: User) => typeInto(user, saleRateInput(), '1'), 'Erreur lors de la mise à jour du taux de vente'],
    ['fees-in-cost', (user: User) => user.click(cumpCheckbox()), 'Erreur lors de la mise à jour du CUMP'],
  ])('a failed %s save with no API detail shows its own message', async (_case, change, expected) => {
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce('network down');
    const user = await openPopup();
    await change(user);
    await save(user);
    expect(await within(popup()!).findByRole('alert')).toHaveTextContent(expected);
  }, 10000);

  it('focusing a tier, sale rate or FX input selects its text', async () => {
    const user = await openPopup();
    const commissionInputs = [tierInputs(tierRows()[0])[0], tierInputs(tierRows()[0])[2], saleRateInput()];
    for (const input of commissionInputs) {
      const spy = vi.spyOn(input, 'select');
      fireEvent.focus(input);
      expect(spy).toHaveBeenCalled();
    }
    await user.click(tab('Change FX'));
    for (const input of fxInputs()) {
      const spy = vi.spyOn(input, 'select');
      fireEvent.focus(input);
      expect(spy).toHaveBeenCalled();
    }
  }, 10000);
});

describe('GlobalConfigPage — broker popup: Change FX tab', () => {
  it('is filled from the broker, rates in %', async () => {
    const user = await openPopup();
    await user.click(tab('Change FX'));
    expect(within(popup()!).getByText(/Plafond mensuel gratuit/i)).toBeInTheDocument();
    expect(fxInputs().map(el => el.value)).toEqual(['1000', '1.00', '1.50']);
  }, 10000);

  it('a broker with null/zero FX fields shows every field empty', async () => {
    const user = await openPopup({ monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null });
    await user.click(tab('Change FX'));
    expect(fxInputs().map(el => el.value)).toEqual(['', '', '']);
  }, 10000);

  it('saving sends the amount as typed and the rates as fractions', async () => {
    const putSpy = mockPut();
    const user = await openPopup();
    await user.click(tab('Change FX'));
    const values = ['2000', '0.5', '0.8'];
    for (const [i, input] of fxInputs().entries()) await typeInto(user, input, values[i]);
    await save(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/fx-commission', { monthly_free_eur: 2000, above_monthly_rate: 0.005, weekend_rate: 0.008 });
  }, 10000);

  it('saving with every FX field cleared sends null/0/null', async () => {
    const putSpy = mockPut();
    const user = await openPopup();
    await user.click(tab('Change FX'));
    for (const input of fxInputs()) await user.clear(input);
    await save(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/fx-commission', { monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null });
  }, 10000);
});

describe('GlobalConfigPage — broker popup: one popup for a new broker and its settings', () => {
  const openNew = async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    await user.type(within(popup()!).getByLabelText(/^Nom/), 'Fresh');
    return user;
  };

  it('a new broker opens on its General tab with the settings the backend gives a new broker', async () => {
    const user = await openNew();
    expect(screen.getByTestId('tabs')).toHaveAttribute('data-active-key', 'general');
    await user.click(tab('Commission'));
    expect(tierRows()).toHaveLength(0);
    expect(saleRateInput()).toHaveDisplayValue('');
    expect(cumpCheckbox().checked).toBe(true);
    await user.click(tab('Change FX'));
    expect(fxInputs().map(el => el.value)).toEqual(['', '', '']);
  }, 10000);

  it('creates the broker, then sends the settings typed in its other tabs to the new id', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const putSpy = mockPut();
    const user = await openNew();
    await user.click(tab('Commission'));
    await user.type(saleRateInput(), '0.3');
    await save(user);
    await waitFor(() => expect(popup()).toBeNull());
    expect(createBrokerAPI).toHaveBeenCalledWith(expect.objectContaining({ name: 'Fresh' }));
    // createBrokerAPI's mock resolves with id 99.
    expect(putSpy.mock.calls).toEqual([['/api/brokers/99/sale-rate', { commission_sale_rate: 0.003 }]]);
  }, 10000);

  it('a setting refused after the creation shows on its tab, and saving again only retries it', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Bad rate')).mockResolvedValue({ data: {} } as any);
    const user = await openNew();
    await user.click(tab('Change FX'));
    await typeInto(user, fxInputs()[1], '2');
    await user.click(tab('Général'));
    await save(user);
    expect(await within(popup()!).findByRole('alert')).toHaveTextContent('Bad rate');
    expect(screen.getByTestId('tabs')).toHaveAttribute('data-active-key', 'fx');
    // The broker exists now: the popup edits it.
    expect(within(popup()!).getByText('Modifier le broker — Fresh')).toBeInTheDocument();
    await save(user);
    await waitFor(() => expect(popup()).toBeNull());
    expect(createBrokerAPI).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledTimes(2);
    expect(putSpy).toHaveBeenLastCalledWith('/api/brokers/99/fx-commission', { monthly_free_eur: null, above_monthly_rate: 0.02, weekend_rate: null });
  }, 10000);

  it('an empty name sends the popup back to its General tab with the error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    await user.click(tab('Commission'));
    await save(user);
    expect(within(popup()!).getByRole('alert')).toHaveTextContent('Le nom est requis');
    expect(screen.getByTestId('tabs')).toHaveAttribute('data-active-key', 'general');
  }, 10000);

  it('marks the tabs holding an unsaved change with a dot', async () => {
    const user = await openPopup();
    const dotted = () => Array.from(popup()!.querySelectorAll('.gc-tab-changed')).map(el => el.closest('[data-testid^="tab-"]')!.getAttribute('data-testid'));
    expect(dotted()).toEqual([]);
    await user.click(cumpCheckbox());
    expect(dotted()).toEqual(['tab-commission']);
    expect(popup()!.querySelector('.gc-tab-changed')).toHaveAttribute('title', 'Modifications non enregistrées');
    await user.click(cumpCheckbox());
    expect(dotted()).toEqual([]);
  }, 10000);
});
