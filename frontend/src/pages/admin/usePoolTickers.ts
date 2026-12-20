// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { usePoolProducts, useAddTickerToPool, useRemoveTickerFromPool } from '../../api/queries';
import { extractApiErrorMessage } from '../../utils/errors';

/**
 * The products of the pool being edited (`poolId`, null while none is or while a new pool isn't
 * saved yet) and their add/remove actions, each saved at once. Each action resolves to the
 * error message of a failure, null on success. Each change refreshes every screen showing pool
 * figures, the pools list's product counts included.
 */
export function usePoolTickers(poolId: number | null) {
  const { t } = useTranslation();
  const addTickerToPool = useAddTickerToPool();
  const removeTickerFromPool = useRemoveTickerFromPool();
  const { data: poolProducts = [], refetch } = usePoolProducts(poolId);

  // Runs one action on the edited pool. Only called from the products panel, which renders only
  // while poolId is set.
  const run = async (action: (id: number, ticker: string) => Promise<unknown>, ticker: string) => {
    try {
      await action(poolId!, ticker);
      refetch();
      return null;
    } catch (e) {
      return extractApiErrorMessage(e, t('error.saveFailed'));
    }
  };

  return {
    poolProducts,
    add: (ticker: string) => run(addTickerToPool, ticker),
    remove: (ticker: string) => run(removeTickerFromPool, ticker),
  };
}
