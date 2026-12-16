// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@patternfly/react-core';
import { usePrices } from '../../api/queries';
import type { Product } from '../../types';
import { STALE_DAYS, isPriceStale } from './dashboard.utils';

/**
 * One sub-component per Manuel product so each can call usePrices() unconditionally.
 * Reports staleness to parent via onStale/onFresh callbacks after data loads.
 */
function ManuelProductStalenessCheck({
  product,
  onStale,
  onFresh,
}: {
  product: Product;
  onStale: (name: string) => void;
  onFresh: (name: string) => void;
}) {
  const { data: prices } = usePrices(product.ticker);

  useEffect(() => {
    // prices===undefined means still loading — don't flag yet
    if (prices === undefined) return;

    if (isPriceStale(prices)) {
      onStale(product.name);
    } else {
      onFresh(product.name);
    }
  }, [prices, product.name, onStale, onFresh]);

  return null;
}

/**
 * Fetches prices for every Manuel product and shows a warning Alert listing
 * those whose latest price is absent or older than 30 days.
 */
export default function StalePriceWarning({ manuelProducts }: { manuelProducts: Product[] }) {
  const { t } = useTranslation();
  const [staleNames, setStaleNames] = useState<string[]>([]);

  // useCallback + early return on same-value prevent infinite re-render:
  // filter() always returns a new array ref even when unchanged, causing
  // ManuelProductStalenessCheck's useEffect to re-fire on every render.
  const handleStale = useCallback((name: string) => {
    /* v8 ignore next -- @preserve */
    setStaleNames((prev) => prev.includes(name) ? prev : [...prev, name]);
  }, []);

  const handleFresh = useCallback((name: string) => {
    setStaleNames((prev) => {
      const idx = prev.indexOf(name);
      return idx === -1 ? prev : prev.filter((n) => n !== name);
    });
  }, []);

  return (
    <>
      {manuelProducts.map((p) => (
        <ManuelProductStalenessCheck
          key={p.ticker}
          product={p}
          onStale={handleStale}
          onFresh={handleFresh}
        />
      ))}
      {staleNames.length > 0 && (
        <Alert
          variant="warning"
          isInline
          title={t('dashboard.stalePriceWarning', { days: STALE_DAYS, names: staleNames.join(', ') })}
          style={{ marginBottom: '1rem' }}
        />
      )}
    </>
  );
}
