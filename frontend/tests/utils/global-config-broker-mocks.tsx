// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Setup shared by the GlobalConfigPage CommissionManager test files (broker table, the broker
 * popup's General, trading settings and Produits tabs, broker deletion). `vi.mock` is hoisted per file, so each file keeps its
 * own `vi.mock(...)` lines and hands them these factories:
 *
 *   vi.mock('react-router-dom', () => globalConfigRouterMock);
 *   vi.mock('@tanstack/react-query', () => reactQueryClientMock);
 *   vi.mock('@patternfly/react-core', () => globalConfigPfCoreMock);
 *
 * GlobalConfigPage always renders every manager on one page, so each file still mocks every
 * hook the page reads (`createGlobalConfigQueriesMock` in queries-mock.ts) and fills them all
 * with `setupBrokerHookMocks`.
 */
import { vi } from 'vitest';
import { AxiosError } from 'axios';
import { pfCoreStubs, pfTableStubs } from './patternfly-mocks';
import { queryResult } from './queries-mock';
import { MOCK_PRODUCTS } from './global-config-fixtures';

/** A rejected API call carrying a FastAPI error detail, as apiClient rejects it. */
export function apiError(detail: string): AxiosError {
  const err = new AxiosError('Request failed with status code 400');
  err.response = { data: { detail } } as AxiosError['response'];
  return err;
}

export const globalConfigRouterMock = {
  useParams: () => ({}),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
};

export const reactQueryClientMock = {
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
};

/** PatternFly core and table stubs, with a Modal exposing its title and action slots. */
export const globalConfigPfCoreMock = {
  ...pfCoreStubs,
  ...pfTableStubs,
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <div>{children}</div>
        <button onClick={onClose}>Close modal</button>
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div data-testid="modal-actions">{children}</div>,
  ModalVariant: { medium: 'medium', large: 'large', small: 'small' },
};

export const MOCK_BROKER: any = {
  id: 1,
  name: 'Degiro',
  currency: 'EUR',
  color: '#ff0000',
  is_cto: false,
  portfolio_ids: [1],
  commission_schedule: [{ up_to: 1000, type: 'flat', value: 2 }, { up_to: null, type: 'percent', value: 0.001 }],
  commission_sale_rate: 0.005,
  include_fees_in_cump: true,
  allowed_tickers: ['AAPL'],
  monthly_free_eur: 1000,
  above_monthly_rate: 0.01,
  weekend_rate: 0.015,
};

export const MOCK_PORTFOLIO = { id: 1, name: 'Portfolio 1' };

/** Fills every hook of the mocked '../api/queries' module the page reads with one broker. */
export function setupBrokerHookMocks(queriesMock: any) {
  queriesMock.useSystemSetting.mockReturnValue({ data: { value: '0.004' } });
  queriesMock.useSetSystemSetting.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false });
  queriesMock.useAllBrokers.mockReturnValue(queryResult([MOCK_BROKER]));
  queriesMock.usePortfolios.mockReturnValue({ data: [MOCK_PORTFOLIO] });
  queriesMock.useProducts.mockReturnValue({ data: MOCK_PRODUCTS, refetch: vi.fn() });
  // GlobalConfigPage renders every manager at once (RegionManager, MarketCountryManager,
  // SectorManager, EquityPremiumManager alongside CommissionManager) — each destructures
  // `data` with a default (e.g. `const { data: regions = [] } = useMacroRegions()`), which
  // only works if the hook itself returns an object at all. Without these, the mocked hooks
  // return undefined and the destructure throws.
  queriesMock.useMacroRegions.mockReturnValue({ data: [], refetch: vi.fn() });
  queriesMock.useCountryPerfConfigs.mockReturnValue({ data: [], refetch: vi.fn() });
  queriesMock.useSectorPerfConfigs.mockReturnValue({ data: [], refetch: vi.fn() });
  queriesMock.useEquityPremiumConfigs.mockReturnValue({ data: [], refetch: vi.fn() });
  queriesMock.useBondPerfConfigs.mockReturnValue({ data: [], refetch: vi.fn() });
}
