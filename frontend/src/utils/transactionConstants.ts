// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared between the transactions page components (pages/transactions/) and
// useTransactionForm.ts (TransactionModal's extracted logic) — kept in its own
// module to avoid a circular import between those components and the hook.
/* v8 ignore next -- @preserve */
export const TRANSACTION_TYPES = ['Dépôt/Retrait', 'Actif', 'Frais', 'Revenu'] as const;
/* v8 ignore next -- @preserve */
export const LIQUIDITE_TICKER = 'LIQUIDITE.EURO';

const CASH_TICKER_PREFIX = 'LIQUIDITE.';

// Cash product of a currency, same rule as the backend's cash_service.cash_ticker:
// LIQUIDITE.EURO for EUR, LIQUIDITE.<ISO code> otherwise (issue #186).
export const cashTicker = (currency: string): string =>
  currency === 'EUR' ? LIQUIDITE_TICKER : `${CASH_TICKER_PREFIX}${currency}`;

export const isCashTicker = (ticker: string): boolean => ticker.startsWith(CASH_TICKER_PREFIX);

// Currencies a broker holds cash in, main currency first (backend: broker_wallets).
export const brokerWallets = (broker: { currency: string; cash_currencies?: string[] | null }): string[] => [
  broker.currency,
  ...(broker.cash_currencies ?? []).filter((c) => c !== broker.currency),
];
