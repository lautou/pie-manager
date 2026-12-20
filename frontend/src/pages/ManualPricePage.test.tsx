// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for ManualPricePage
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';
import { formatPrice, localDateStr } from '../utils/format';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// Mock PatternFly core — override Badge, Label, Spinner and DatePicker for assertions
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  // FrDatePicker wraps DatePicker: this stub shows the dd/mm/yyyy value and hands a parsed date
  // back, the way the real picker does for a complete date.
  DatePicker: ({ value, onChange, id, placeholder, isDisabled }: any) => (
    <input
      data-testid="date-picker"
      id={id}
      type="text"
      value={value ?? ''}
      placeholder={placeholder}
      disabled={isDisabled}
      onChange={(e) => {
        const v = e.target.value;
        onChange?.(e, v, v ? new Date(`${v.split('/').reverse().join('-')}T12:00:00`) : undefined);
      }}
    />
  ),
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
  Label: ({ children, color }: any) => (
    <span data-testid="label" data-color={color}>{children}</span>
  ),
  Spinner: ({ size, 'aria-label': ariaLabel }: any) => (
    <div data-testid={`spinner-${size || 'xl'}`} aria-label={ariaLabel} />
  ),
  CardHeader: ({ children }: any) => <>{children}</>,
  Card: ({ children }: any) => <div data-testid="price-card">{children}</div>,
}));

const mockUseProducts = vi.fn();
const mockUsePrices = vi.fn();
const mockUseCreatePrice = vi.fn();
const mockUseHoldings = vi.fn();

vi.mock('../api/queries', () => ({
  useProducts: () => mockUseProducts(),
  usePrices: (...args: any[]) => mockUsePrices(...args),
  useCreatePrice: () => mockUseCreatePrice(),
  useHoldings: (...args: any[]) => mockUseHoldings(...args),
}));

const goldProduct = makeProduct({
  ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR',
});
const silverProduct = makeProduct({
  ticker: 'SILV', name: 'Argent physique', category: 'Actif', instrument_type: 'Or physique', currency: 'USD',
});
const shareProduct = makeProduct({
  ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD',
});

const goldPrice = { id: 1, ticker: 'GOLD', date: '2024-01-01', price: 1800, currency: 'EUR', source: 'manual' };

import ManualPricePage from './ManualPricePage';

const mockMutate = vi.fn();

function setup({ products = [goldProduct], prices = [] as unknown[], createPrice = {} } = {}) {
  mockUseProducts.mockReturnValue(queryResult(products));
  mockUsePrices.mockReturnValue(queryResult(prices));
  mockUseCreatePrice.mockReturnValue({ mutateAsync: mockMutate, isPending: false, isError: false, ...createPrice });
  const user = userEvent.setup({ delay: null });
  render(<ManualPricePage />);
  return user;
}

const priceInput = () => screen.getByRole('spinbutton') as HTMLInputElement;
const dateInput = () => screen.getByTestId('date-picker') as HTMLInputElement;
const saveButton = () => screen.getByText('Enregistrer').closest('button')!;
const ageLabel = () => screen.getByTestId('label');

describe('ManualPricePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMutate.mockReset().mockResolvedValue({});
    // This portfolio holds every ticker used below unless a test says otherwise (issue #75).
    mockUseHoldings.mockReturnValue(queryResult([{ ticker: 'GOLD' }, { ticker: 'SILV' }, { ticker: 'AAPL' }]));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('page states', () => {
    it.each([
      ['products', () => mockUseProducts.mockReturnValue({ data: undefined, isLoading: true, isError: false })],
      ['holdings', () => {
        mockUseProducts.mockReturnValue(queryResult([goldProduct]));
        mockUseHoldings.mockReturnValue({ data: undefined, isLoading: true });
      }],
    ])('shows only a spinner while the %s are loading', (_label, arrange) => {
      arrange();
      render(<ManualPricePage />);
      expect(screen.getByTestId('spinner-xl')).toHaveAttribute('aria-label', 'Chargement…');
      expect(screen.queryByText('Saisie des prix manuels')).toBeNull();
    });

    it('shows the price loading error instead of the page when products fail to load', () => {
      mockUseProducts.mockReturnValue({ data: undefined, isLoading: false, isError: true });
      render(<ManualPricePage />);
      expect(screen.getByTestId('alert-danger')).toHaveTextContent('Erreur lors du chargement des prix.');
      expect(screen.queryByText('Saisie des prix manuels')).toBeNull();
    });

    it('reads the holdings of the portfolio in the URL', () => {
      setup();
      expect(mockUseHoldings).toHaveBeenCalledWith('1');
    });

    it.each([
      ['a held product that is not physical gold', [shareProduct], [{ ticker: 'AAPL' }]],
      // The catalog has one OR.PHYSIQUE row shared by every portfolio (issue #75).
      ['a physical gold product this portfolio never held', [goldProduct], [{ ticker: 'AAPL' }]],
    ])('shows the empty note and no card for %s', (_label, products, holdings) => {
      mockUseHoldings.mockReturnValue(queryResult(holdings));
      setup({ products });
      expect(screen.getByText('Saisie des prix manuels')).toBeInTheDocument();
      expect(screen.getByText('Aucun produit à cotation manuelle trouvé')).toBeInTheDocument();
      expect(screen.queryByTestId('price-card')).toBeNull();
    });

    it('shows one card per held manual product, with its name and ticker, and no empty note', () => {
      setup({ products: [goldProduct, shareProduct, silverProduct] });
      const cards = screen.getAllByTestId('price-card');
      expect(cards).toHaveLength(2);
      expect(within(cards[0]).getByText('Or physique')).toBeInTheDocument();
      expect(within(cards[0]).getByTestId('badge')).toHaveTextContent('GOLD');
      expect(within(cards[1]).getByText('Argent physique')).toBeInTheDocument();
      expect(within(cards[1]).getByTestId('badge')).toHaveTextContent('SILV');
      expect(mockUsePrices.mock.calls.map(([ticker]) => ticker)).toEqual(['GOLD', 'SILV']);
      expect(screen.queryByText('Aucun produit à cotation manuelle trouvé')).toBeNull();
    });
  });

  describe('last known price', () => {
    it('shows the latest price in its own currency with its date, and pre-fills the form with it', () => {
      setup({ prices: [{ ...goldPrice, currency: 'USD' }, { ...goldPrice, date: '2023-12-01', price: 1700 }] });
      const line = screen.getByText('Dernier prix connu :').parentElement!;
      expect(line).toHaveTextContent(formatPrice(1800, 'USD').replace(/\s/g, ' '));
      expect(line).toHaveTextContent('(01/01/2024)');
      expect(priceInput()).toHaveValue(1800);
      expect(saveButton()).not.toBeDisabled();
    });

    it('says no price is recorded, with a red warning, and leaves the form empty', () => {
      setup();
      expect(screen.getByText(/^Aucun prix enregistré/)).toBeInTheDocument();
      expect(ageLabel()).toHaveAttribute('data-color', 'red');
      expect(ageLabel()).toHaveTextContent('⚠ Aucun prix enregistré');
      expect(screen.queryByText('Dernier prix connu :')).toBeNull();
      expect(priceInput()).toHaveValue(null);
      expect(saveButton()).toBeDisabled();
    });

    it('shows a small spinner instead of the price while the prices are loading', () => {
      mockUseProducts.mockReturnValue(queryResult([goldProduct]));
      mockUsePrices.mockReturnValue({ data: undefined, isLoading: true });
      mockUseCreatePrice.mockReturnValue({ mutateAsync: mockMutate, isPending: false, isError: false });
      render(<ManualPricePage />);
      expect(screen.getByTestId('spinner-sm')).toHaveAttribute('aria-label', 'Chargement…');
      expect(screen.queryByText(/Aucun prix enregistré/)).toBeNull();
      expect(screen.queryByText('Dernier prix connu :')).toBeNull();
    });

    it.each([
      [0, 'green', 'Mis à jour il y a 0 j'],
      [7, 'green', 'Mis à jour il y a 7 j'],
      [8, 'orange', 'Mis à jour il y a 8 j'],
      [30, 'orange', 'Mis à jour il y a 30 j'],
      [31, 'red', '⚠ 31 j sans mise à jour'],
    ])('a price %i days old gets a %s "%s" badge', (days, color, text) => {
      setup({ prices: [{ ...goldPrice, date: localDateStr(-days) }] });
      expect(ageLabel()).toHaveAttribute('data-color', color);
      expect(ageLabel()).toHaveTextContent(text);
    });
  });

  describe('price form', () => {
    it.each([
      ['its currency', silverProduct, 'Prix (USD)'],
      ['EUR when it has no currency', makeProduct({ ...goldProduct, currency: '' }), 'Prix (EUR)'],
    ])('labels the price field with %s', (_label, product, label) => {
      mockUseHoldings.mockReturnValue(queryResult([{ ticker: product.ticker }]));
      setup({ products: [product] });
      expect(screen.getByText(label)).toBeInTheDocument();
    });

    it('defaults the date to today', () => {
      setup();
      const [y, m, d] = localDateStr().split('-');
      expect(dateInput()).toHaveValue(`${d}/${m}/${y}`);
    });

    it('saves the pre-filled price for today as a manual price in the product currency', async () => {
      const user = setup({ products: [makeProduct({ ...goldProduct, currency: '' })], prices: [goldPrice] });
      await user.click(saveButton());
      expect(mockMutate).toHaveBeenCalledWith({
        ticker: 'GOLD', date: localDateStr(), price: 1800, currency: 'EUR', source: 'manual',
      });
    });

    it('saves the price and date typed by the user', async () => {
      const user = setup({ prices: [goldPrice] });
      await user.clear(priceInput());
      await user.type(priceInput(), '2000.5');
      fireEvent.change(dateInput(), { target: { value: '03/02/2024' } });
      expect(dateInput()).toHaveValue('03/02/2024');
      await user.click(saveButton());
      expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ date: '2024-02-03', price: 2000.5 }));
    });

    it.each([
      ['the price is cleared', () => fireEvent.change(priceInput(), { target: { value: '' } })],
      ['the price is 0', () => fireEvent.change(priceInput(), { target: { value: '0' } })],
      ['the date is cleared', () => fireEvent.change(dateInput(), { target: { value: '' } })],
    ])('cannot save once %s', (_label, change) => {
      setup({ prices: [goldPrice] });
      expect(saveButton()).not.toBeDisabled();
      change();
      expect(saveButton()).toBeDisabled();
    });

    it('a cleared price leaves the field empty', () => {
      setup({ prices: [goldPrice] });
      fireEvent.change(priceInput(), { target: { value: '' } });
      expect(priceInput()).toHaveValue(null);
    });

    it('selects the price text when the field receives focus', () => {
      setup({ prices: [goldPrice] });
      const selectSpy = vi.spyOn(priceInput(), 'select');
      fireEvent.focus(priceInput());
      expect(selectSpy).toHaveBeenCalled();
    });

    it('shows a success message after saving and hides it 3 seconds later', async () => {
      vi.useFakeTimers();
      setup({ prices: [goldPrice] });

      await act(async () => {
        fireEvent.click(saveButton());
      });
      expect(screen.getByTestId('alert-success')).toHaveTextContent('Prix enregistré avec succès.');

      await act(async () => {
        vi.advanceTimersByTime(2999);
      });
      expect(screen.getByTestId('alert-success')).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.queryByTestId('alert-success')).toBeNull();
    });

    it('shows no success message when the save fails', async () => {
      mockMutate.mockRejectedValueOnce(new Error('Price save failed'));
      const user = setup({ prices: [goldPrice] });
      await user.click(saveButton());
      expect(mockMutate).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alert-success')).toBeNull();
    });

    it('shows a generic save error when the mutation failed without a backend message', () => {
      setup({ createPrice: { isError: true, error: new Error('network down') } });
      expect(screen.getByTestId('alert-danger')).toHaveTextContent('Erreur');
    });

    it('shows the backend error the mutation failed with', () => {
      const error = { response: { data: { detail: [{ type: 'float_parsing', msg: 'Input should be a valid number' }] } } };
      setup({ createPrice: { isError: true, error } });
      expect(screen.getByTestId('alert-danger')).toHaveTextContent('Input should be a valid number');
    });

    it('disables the button and shows "Enregistrement…" with a spinner while saving', () => {
      setup({ prices: [goldPrice], createPrice: { isPending: true } });
      const button = screen.getByText(/Enregistrement…/).closest('button')!;
      expect(button).toBeDisabled();
      expect(within(button).getByTestId('spinner-sm')).toHaveAttribute('aria-label', 'Enregistrement…');
      expect(screen.queryByText('Enregistrer')).toBeNull();
    });
  });
});
