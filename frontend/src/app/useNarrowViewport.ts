// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from 'react';

// PatternFly's own `xl` breakpoint (--pf-v6-global--breakpoint--xl: 75rem).
const SIDEBAR_NARROW_BREAKPOINT_PX = 1200;

// How often to re-check window.innerWidth for the lifetime of the component (see the
// doc comment on useNarrowViewport for why a bounded startup window isn't enough).
const NARROW_CHECK_INTERVAL_MS = 500;

/**
 * PatternFly's Page component (isManagedSidebar) tracks "mobile" via a ResizeObserver
 * on its own container, measured once near mount — this races the native WebView2
 * launcher's asynchronous initial window-bounds call and never self-corrects if the
 * window isn't resized again after launch (issue #118: confirmed live that PatternFly's
 * internal isMobile flag stayed false even though window.innerWidth was genuinely
 * narrow). Track narrowness ourselves from window.innerWidth instead, and drive the
 * sidebar's visibility via a direct inline style (higher specificity than PatternFly's
 * own CSS, so it doesn't matter whether PatternFly's own isMobile ever gets detected
 * correctly).
 *
 * A single deferred re-check, and even a bounded 10s startup poll, both confirmed live
 * to still not be enough: window.innerWidth can stay wrong well past either window. The
 * native launcher does real blocking work at startup (Postgres init, migrations,
 * spawning the backend) before it's idle enough to process WM_SIZE and call PutBounds
 * with the real window bounds, and how long that takes isn't bounded or predictable
 * (e.g. slower under virtualization). There is also no guarantee WebView2 dispatches a
 * real 'resize' DOM event for a programmatic PutBounds call the way it does for an
 * end-user drag-resize, so the resize listener alone can't be trusted as a fallback
 * either. Poll for the component's entire lifetime instead of any bounded window — cheap
 * (React bails out of re-rendering when setState receives the same boolean value), and
 * the only way to be correct regardless of how long the native launcher takes to settle.
 */
export function useNarrowViewport(): boolean {
  const [isNarrow, setIsNarrow] = useState(() => window.innerWidth < SIDEBAR_NARROW_BREAKPOINT_PX);
  useEffect(() => {
    const check = () => setIsNarrow(window.innerWidth < SIDEBAR_NARROW_BREAKPOINT_PX);
    check();
    const pollId = window.setInterval(check, NARROW_CHECK_INTERVAL_MS);
    window.addEventListener('resize', check);
    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('resize', check);
    };
  }, []);
  return isNarrow;
}
