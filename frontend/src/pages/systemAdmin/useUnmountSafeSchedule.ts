// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from 'react';

/**
 * A setTimeout that leaving the page cancels. Every delayed callback (task polling, post-sync
 * refresh) goes through it: without this, a recompute poll kept rescheduling itself forever
 * after unmount (issue #180) — and in tests, past jsdom's own teardown.
 */
export function useUnmountSafeSchedule() {
  const mountedRef = useRef(true);
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);
  return (fn: () => void, ms: number) => {
    // An await that resolves after unmount (e.g. an in-flight status request) must not
    // start a new timer.
    if (!mountedRef.current) return;
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  };
}
