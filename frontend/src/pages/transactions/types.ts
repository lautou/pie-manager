// SPDX-License-Identifier: AGPL-3.0-or-later
import type { useTransactionForm } from '../../hooks/useTransactionForm';

/** Everything the transaction form hook returns; each form section picks the fields it needs. */
export type TransactionFormApi = ReturnType<typeof useTransactionForm>;
