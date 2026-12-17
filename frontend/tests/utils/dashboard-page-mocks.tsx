// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared mocks and fixtures for the DashboardPage.*.test.tsx files that stub recharts (every
// file except DashboardPage.treemap.test.tsx, which renders the real Treemap).
//
// vi.mock is hoisted per file, so each test file keeps its own vi.mock(...) lines and loads the
// factory bodies from here lazily, e.g.
//   vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
// The vi.fn instances below are shared by the factories and the tests of one file: a test file
// and its dynamic import resolve to the same module instance.
import { vi } from 'vitest';
import { pfCoreStubs, pfTableStubs } from './patternfly-mocks';
import { queryResult } from './queries-mock';
import { makeCapitalGains, makeDashboard, makeHolding, makePoolDashboard } from './factories';

export const mockNavigate = vi.fn();
export const mockUseDashboard = vi.fn();
export const mockUseHoldings = vi.fn();
export const mockUseProducts = vi.fn();
export const mockUsePrices = vi.fn();
export const mockUseCapitalGains = vi.fn();

export const mockDashboard = makeDashboard({
  total_eur: 100000,
  invested_eur: 99000,
  offensive_eur: 50000,
  defensive_eur: 50000,
  liquidity_eur: 1000,
  last_updated: '2024-01-01',
  pools: [
    makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 }),
    makePoolDashboard({ id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 }),
  ],
});

export const mockPositions = [
  makeHolding({ ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie', quantity: 10, last_price: 150, value_eur: 1500, currency: 'USD' }),
];

export const mockCapitalGains = makeCapitalGains({
  total_unrealized_pv: 1234.56,
  total_realized_pv: 500.00,
  total_pv: 1734.56,
});

/** The beforeEach of every DashboardPage test: no holdings, no Manuel product (so
 *  StalePriceWarning renders nothing), no prices, capital gains loaded. */
export function resetDashboardMocks() {
  vi.clearAllMocks();
  mockUseHoldings.mockReturnValue({ data: [] });
  mockUseProducts.mockReturnValue({ data: [] });
  mockUsePrices.mockReturnValue({ data: [] });
  mockUseCapitalGains.mockReturnValue(queryResult(mockCapitalGains));
}

/** 'react-router-dom': portfolio 1, navigation recorded in mockNavigate. */
export function routerMock() {
  return {
    useParams: () => ({ portfolioId: '1' }),
    useNavigate: () => mockNavigate,
    Link: ({ children }: any) => <a>{children}</a>,
  };
}

/** '@patternfly/react-core': the shared stubs, with a Modal exposing test ids for assertions. */
export function coreMock() {
  return {
    ...pfCoreStubs,
    Modal: ({ children, isOpen, onClose }: any) =>
      isOpen ? (
        <div data-testid="modal">
          <button data-testid="modal-close" onClick={onClose}>Close</button>
          {children}
        </div>
      ) : null,
    ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
    ModalBody: ({ children }: any) => <>{children}</>,
    ModalVariant: { medium: 'medium' },
  };
}

/** '@patternfly/react-table'. */
export function tableMock() {
  return pfTableStubs;
}

/** Runs the mutation callbacks a donut hover handler returns, so their inner functions run. */
function runMutations(results: unknown) {
  if (Array.isArray(results)) {
    for (const r of results) {
      if (r?.mutation) try { r.mutation(); } catch { /* ignore */ }
    }
  }
}

/** '@patternfly/react-charts/victory': a ChartDonut exposing its event handlers. Each datum's
 *  label is rendered into data-labels; one segment per datum fires onClick/onMouseOver/onMouseOut,
 *  and an extra "donut-null-segment" fires onClick with an undefined pool name. */
export function chartsMock() {
  return {
    ChartDonut: ({ events, data, labels }: any) => {
      const labelStrings: string[] = [];
      if (labels && data) {
        for (const d of data) {
          try { labelStrings.push(labels({ datum: d })); } catch { /* ignore */ }
        }
      }
      return (
        <div data-testid="chart-donut" data-labels={labelStrings.join('|')}>
          <div
            data-testid="donut-null-segment"
            onClick={() => {
              if (events && events[0]?.eventHandlers?.onClick) {
                events[0].eventHandlers.onClick({} as any, { datum: { x: undefined } });
              }
            }}
          />
          {data?.map((d: any, i: number) => (
            <div
              key={i}
              data-testid={`donut-segment-${i}`}
              onClick={() => {
                if (events && events[0]?.eventHandlers?.onClick) {
                  events[0].eventHandlers.onClick({} as any, { datum: d });
                }
              }}
              onMouseEnter={() => {
                if (events && events[0]?.eventHandlers?.onMouseOver) {
                  runMutations(events[0].eventHandlers.onMouseOver());
                }
              }}
              onMouseLeave={() => {
                if (events && events[0]?.eventHandlers?.onMouseOut) {
                  runMutations(events[0].eventHandlers.onMouseOut());
                }
              }}
            />
          ))}
        </div>
      );
    },
    ChartThemeColor: { multi: 'multi', green: 'green' },
  };
}

/** 'recharts': the "treemap" cell fires a depth-2 (asset AAPL) click, the "treemap-pool" cell a
 *  depth-1 (pool Asie) click. */
export function rechartsMock() {
  return {
    Treemap: ({ onClick }: any) => (
      <>
        <div
          data-testid="treemap"
          onClick={() => onClick?.({ depth: 2, name: 'AAPL' })}
        />
        <div
          data-testid="treemap-pool"
          onClick={() => onClick?.({ depth: 1, name: 'Asie' })}
        />
      </>
    ),
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  };
}

/** '../components/SyncBadge'. */
export function syncBadgeMock() {
  return { default: () => <span data-testid="sync-badge" /> };
}

/** '../utils/format': the real module with deterministic formatters. */
export function formatMock(original: Record<string, unknown>) {
  return {
    ...original,
    formatCashBreakdown: (b?: { currency: string; balance: number }[]) =>
      b && b.some((x) => x.currency !== 'EUR') ? b.map((x) => `${x.balance} ${x.currency}`).join(' · ') : '',
    formatUnitPrice: (v: number, _c?: string) => `${v} €`,
    dateToLocalStr: (d?: Date) => d ? `${d.getFullYear()}-01-01` : '2026-01-01',
    localDateStr: (_offset?: number) => '2026-01-01',
    formatEUR: (val: number) => `${val.toFixed(2)} €`,
    formatPct1: (val: number) => `${val.toFixed(1)} %`,
  };
}

/** '../api/queries': the hooks DashboardPage reads, driven by the mockUse* functions above. */
export function queriesMock() {
  return {
    useDashboard: (...args: any[]) => mockUseDashboard(...args),
    useHoldings: (...args: any[]) => mockUseHoldings(...args),
    useProducts: () => mockUseProducts(),
    usePrices: (...args: any[]) => mockUsePrices(...args),
    useCapitalGains: (...args: any[]) => mockUseCapitalGains(...args),
    useEtfComposition: () => queryResult(undefined),
  };
}
