// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

/**
 * Wraps an API call so it refreshes the screens it affects: the returned function has the
 * call's own signature and, once the call succeeds, runs `invalidate`. Call sites keep their
 * own loading/error state and never list query keys themselves. `fn` and `invalidate` must be
 * module-level functions (stable identities).
 */
export function useInvalidatingMutation<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  invalidate: (qc: QueryClient, ...args: A) => void,
): (...args: A) => Promise<R> {
  const qc = useQueryClient();
  return useCallback(async (...args: A) => {
    const result = await fn(...args);
    invalidate(qc, ...args);
    return result;
  }, [qc, fn, invalidate]);
}
